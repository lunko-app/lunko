import { createHash } from 'node:crypto'

import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals'

import type { MessagingOptions, MessagingText } from './port'
import type { RevokedCleanup } from './revoked-devices'
import { connectMessaging } from './xmtp'

// The hidden group of the account's own devices, against a stand-in for the messaging library: where notes go,
// which notes count, what the live reader keeps out of the chats, and what revoking one device asks of the network.

const MARK = '{"lunko":"devices","v":1}'
const mockMe = 'inbox-me'
const mockMine = 'aa'.repeat(32)
const OTHER = 'bb'.repeat(32)
const mockPhoneAddress = '0x' + '11'.repeat(20)
const mockRecoveryAddress = '0x' + '22'.repeat(20)
const SUBJECT = 'k1_' + 'S'.repeat(32)

interface FakeMessage {
  id: string
  conversationId: string
  senderInboxId: string
  sentAt: { ns: bigint }
  deliveryStatus: string
  content: { kind: string; value?: string }
}

interface FakeGroup {
  id: string
  /** Who made the group; this inbox when left out. */
  creator?: string
  createdAt: { ns: bigint }
  appData: string
  members: string[]
  messages: FakeMessage[]
}

const mockNet = {
  /** Accepted one-to-one chats by id, each with the ids of its duplicates. */
  dms: {} as Record<string, string[]>,
  groups: [] as FakeGroup[],
  installations: [mockMine, OTHER],
  identities: [mockPhoneAddress, mockRecoveryAddress, '0x' + '33'.repeat(20)],
  calls: [] as string[],
  live: [] as FakeMessage[],
  clock: 1n,
  /** The network is out of reach: every sync fails. */
  offline: false,
  /** How many times the list of chats fails to open. */
  listFails: 0,
  /** Chats the person no longer accepts. */
  denied: [] as string[],
  /** A silent message waits for this. */
  receiptWaits: null as Promise<void> | null,
}

function mockMessage(conversationId: string, sender: string, value: string): FakeMessage {
  mockNet.clock += 1n
  return {
    content: { kind: 'text', value },
    conversationId,
    deliveryStatus: 'published',
    id: `m${mockNet.clock}`,
    senderInboxId: sender,
    sentAt: { ns: mockNet.clock * 1_000_000_000n },
  }
}

/** A stand-in for an installation key's signature: the digest of the installation and the text. */
function mockSign(installation: string, text: string): Uint8Array {
  return new Uint8Array(createHash('sha256').update(`${installation}\n${text}`).digest())
}

function mockGroupApi(group: FakeGroup) {
  return {
    createdAt: group.createdAt,
    creatorInboxId: group.creator ?? mockMe,
    id: group.id,
    members: async () => group.members.map((inboxId) => ({ inboxId })),
    // As the library pages: the messages sent after `sentAfter`, in the asked order, at most `limit`.
    messages: async ({
      direction,
      limit,
      sentAfter,
    }: { direction?: string; limit?: number; sentAfter?: { ns: bigint } } = {}) => {
      const after = sentAfter ? group.messages.filter((item) => item.sentAt.ns > sentAfter.ns) : [...group.messages]
      const ordered = direction === 'descending' ? after.reverse() : after
      return limit === undefined ? ordered : ordered.slice(0, limit)
    },
    sendText: async (text: string) => {
      group.messages.push(mockMessage(group.id, mockMe, text))
      mockNet.calls.push(`send ${group.id}`)
      return 'sent'
    },
    state: async () => ({
      appData: group.appData,
      common: { consentState: mockNet.denied.includes(group.id) ? 'denied' : 'allowed' },
      name: '',
    }),
    sync: async (): Promise<void> => {
      if (mockNet.offline) throw new Error('offline')
    },
  }
}

const mockIdentityOf = (identifier: string) => ({ identifier, kind: 'ethereum' })

jest.mock('@xmtp/react-native-sdk', () => ({
  Client: {
    create: async () => ({
      conversations: {
        createDm: async () => ({
          id: 'dm-1',
          sendText: async (text: string) => {
            mockNet.calls.push(`text ${text}`)
            return 'sent'
          },
        }),
        createGroup: async (members: string[], options: { appData: string }) => {
          const group: FakeGroup = {
            appData: options.appData,
            createdAt: { ns: (mockNet.clock += 1n) },
            id: `g${mockNet.groups.length + 1}`,
            members: [mockMe, ...members],
            messages: [],
          }
          mockNet.groups.push(group)
          mockNet.calls.push(`create ${group.id}`)
          return mockGroupApi(group)
        },
        getById: async (id: string) => {
          const group = mockNet.groups.find((item) => item.id === id)
          if (group) return mockGroupApi(group)
          return {
            debugInfo: async () => ({
              localCommitLog: mockNet.calls.includes(`receipt ${id}`) ? 'Some("UpdateGroupMembership")' : '',
            }),
            id,
            peerInboxId: async () => 'inbox-friend',
            sendReadReceipt: async () => {
              mockNet.calls.push(`receipt ${id}`)
              await mockNet.receiptWaits
            },
            state: async () => ({ consentState: mockNet.denied.includes(id) ? 'denied' : 'allowed' }),
            sync: async (): Promise<void> => undefined,
          }
        },
        listDms: async () => {
          if (mockNet.listFails-- > 0) throw new Error('the database is busy')
          return Object.entries(mockNet.dms).map(([id, twins]) => ({
            duplicateDms: async () => twins.map((twin) => ({ id: twin })),
            id,
          }))
        },
        listGroups: async () => mockNet.groups.map(mockGroupApi),
        streamAllMessages: () => ({
          end: async () => undefined,
          onValue: async (callback: (message: FakeMessage) => Promise<void>) => {
            for (const message of mockNet.live) await callback(message)
            await new Promise(() => {})
          },
        }),
        syncAll: async () => {
          if (mockNet.offline) throw new Error('offline')
        },
      },
      inboxId: mockMe,
      inboxState: async () => ({
        identities: mockNet.identities.map(mockIdentityOf),
        inboxId: mockMe,
        installations: mockNet.installations.map((id) => ({ id })),
        recoveryIdentity: mockIdentityOf(mockRecoveryAddress),
      }),
      installationId: mockMine,
      signWithInstallationKey: async (text: string) => mockSign(mockMine, text),
      preferences: { consentState: async () => 'allowed' },
      removeAccount: async (_signer: unknown, identity: { identifier: string }) => {
        mockNet.calls.push(`remove ${identity.identifier}`)
      },
      revokeInstallations: async (_signer: unknown, ids: string[]) => {
        mockNet.calls.push(`revoke ${ids.join(',')}`)
        mockNet.installations = mockNet.installations.filter((id) => !ids.includes(id))
      },
    }),
  },
  generateInboxId: () => mockMe,
  verifySignedWithPublicKey: async (text: string, signature: Uint8Array, key: Uint8Array) =>
    Buffer.from(mockSign(Buffer.from(key).toString('hex'), text)).equals(Buffer.from(signature)),
  Timestamp: function Timestamp(this: { ns: bigint }, mockNs: bigint) {
    this.ns = mockNs
  },
  LocalSigningKey: {
    fromBytes: async () => ({ identity: async () => mockIdentityOf(mockRecoveryAddress) }),
    fromHex: () => ({ identity: async () => mockIdentityOf(mockPhoneAddress) }),
  },
}))
jest.mock('expo-secure-store', () => ({
  getItemAsync: async (key: string) =>
    key === 'messaging.opened-inbox' ? null : key === 'messaging.database-key' ? 'ab'.repeat(32) : 'cd'.repeat(32),
  setItemAsync: async () => undefined,
}))
jest.mock('expo-file-system', () => ({ Directory: class {}, Paths: { document: {} } }))

async function open(
  onText: (text: MessagingText) => void = () => undefined,
  onDeviceNote?: () => void,
  memoryOf?: MessagingOptions['memoryOf'],
) {
  const session = await connectMessaging({
    getToken: async () => ({ expiresAt: '2030-01-01T00:00:00Z', token: 't' }),
    ...(memoryOf ? { memoryOf } : {}),
    onDeviceNote,
    onError: () => undefined,
    onText,
    serverUrl: 'https://xmtp.test',
  })
  mockOpened.push(session)
  return session
}

/** What a note signs: its fields in their fixed order. */
const signed = (fields: Record<string, unknown>) =>
  JSON.stringify({
    address: fields.address,
    installation: fields.installation,
    kind: 'lunko-device',
    name: fields.name,
    seen: fields.seen,
    subject: fields.subject,
    v: 2,
  })

/** A note of `installation`, signed by it, or by `signedBy` when another installation forges it. */
function note(installation: string, extra: Record<string, unknown> = {}, signedBy = installation): string {
  const fields = {
    address: '0x' + '44'.repeat(20),
    installation,
    name: 'Pixel 8',
    seen: [],
    subject: 'k1_' + 'T'.repeat(32),
    ...extra,
  }
  const text = signed(fields)
  return JSON.stringify({ ...JSON.parse(text), sig: Buffer.from(mockSign(signedBy, text)).toString('hex') })
}

function devicesGroup(members = [mockMe]): FakeGroup {
  const group: FakeGroup = { appData: MARK, createdAt: { ns: 1n }, id: 'g-devices', members, messages: [] }
  mockNet.groups.push(group)
  return group
}

// Stops the timers of every session; the stand-in's reader never ends, so nothing waits for it.
const mockOpened: Awaited<ReturnType<typeof connectMessaging>>[] = []
afterEach(() => {
  for (const session of mockOpened.splice(0)) void session.disconnect?.()
})

beforeEach(() => {
  mockNet.listFails = 0
  mockNet.denied = []
  mockNet.receiptWaits = null
  mockNet.dms = {}
  mockNet.groups = []
  mockNet.installations = [mockMine, OTHER]
  mockNet.identities = [mockPhoneAddress, mockRecoveryAddress, '0x' + '33'.repeat(20)]
  mockNet.calls = []
  mockNet.live = []
  mockNet.offline = false
})

describe('the hidden group of own devices', () => {
  it('is made once, holds this phone’s note, and takes no note that says nothing new', async () => {
    const session = await open()
    await session.announceDevice?.({ name: 'Seeker', subject: SUBJECT })
    expect(mockNet.calls).toEqual(['create g1', 'send g1'])
    const sent = JSON.parse(mockNet.groups[0]!.messages[0]!.content.value!) as Record<string, unknown>
    const fields = { address: mockPhoneAddress, installation: mockMine, name: 'Seeker', seen: [], subject: SUBJECT }
    // Signed with this phone's installation key over the fields in their fixed order.
    expect(sent).toEqual({
      ...fields,
      kind: 'lunko-device',
      sig: Buffer.from(mockSign(mockMine, signed(fields))).toString('hex'),
      v: 2,
    })
    await session.announceDevice?.({ name: 'Seeker', subject: SUBJECT })
    expect(mockNet.calls).toEqual(['create g1', 'send g1'])
  })

  it('marks the notes it read of devices still in the inbox, and never a stranger’s group with the same mark', async () => {
    const stranger = devicesGroup([mockMe, 'inbox-stranger'])
    stranger.id = 'g-a-stranger'
    // A stranger made it, handed it over and left: this inbox alone is in it, but it is still the stranger's.
    const handedOver = devicesGroup()
    handedOver.id = 'g-a-handed'
    handedOver.creator = 'inbox-stranger'
    const own = devicesGroup()
    own.messages.push(mockMessage(own.id, mockMe, note(OTHER)), mockMessage(own.id, mockMe, note('cc'.repeat(32))))
    const session = await open()
    await session.announceDevice?.({ name: 'Seeker', subject: SUBJECT })
    expect(mockNet.calls).toEqual(['send g-devices'])
    const sent = JSON.parse(own.messages[2]!.content.value!) as { seen: string[] }
    expect(sent.seen).toEqual([OTHER])
  })

  it('binds an installation by the first note it signed itself, takes only this inbox’s messages, and cleans names', async () => {
    const own = devicesGroup()
    own.messages.push(
      // This phone writes a note for OTHER first: it binds nothing.
      mockMessage(own.id, mockMe, note(OTHER, { name: 'Forged', subject: 'k1_' + 'F'.repeat(32) }, mockMine)),
      mockMessage(own.id, mockMe, note(OTHER, { name: 'Pixel‮ 8\u0007' })),
      mockMessage(own.id, mockMe, note(OTHER, { seen: [mockMine], subject: 'k1_' + 'X'.repeat(32) })),
      mockMessage(own.id, 'inbox-stranger', note('dd'.repeat(32))),
      mockMessage(own.id, mockMe, 'hello'),
      mockMessage(own.id, mockMe, note('ee'.repeat(32), { address: 'not an address' })),
    )
    const session = await open()
    const notes = (await session.ownDevices?.()) ?? []
    expect(notes).toHaveLength(1)
    expect(notes[0]).toMatchObject({
      installation: OTHER,
      name: 'Pixel 8',
      seen: [mockMine],
      subject: 'k1_' + 'T'.repeat(32),
    })
  })

  it('reads every note however long the group’s history is', async () => {
    const own = devicesGroup()
    for (let index = 0; index < 250; index += 1) own.messages.push(mockMessage(own.id, mockMe, 'x'))
    own.messages.push(mockMessage(own.id, mockMe, note(OTHER, { name: 'Late phone' })))
    const session = await open()
    const notes = (await session.ownDevices?.()) ?? []
    expect(notes.map((item) => item.name)).toEqual(['Late phone'])
  })

  it('keeps the notes out of the chats while other group messages go through', async () => {
    const own = devicesGroup()
    const space: FakeGroup = {
      appData: '',
      createdAt: { ns: 2n },
      id: 'g-space',
      members: [mockMe, 'inbox-friend'],
      messages: [],
    }
    mockNet.groups.push(space)
    const handedOver: FakeGroup = {
      appData: MARK,
      createdAt: { ns: 3n },
      creator: 'inbox-stranger',
      id: 'g-handed',
      members: [mockMe],
      messages: [],
    }
    mockNet.groups.push(handedOver)
    mockNet.live = [
      mockMessage(own.id, mockMe, note(OTHER)),
      mockMessage(own.id, mockMe, note(mockMine)),
      // A stranger's group with the mark: kept out of the chats, its notes never answered.
      mockMessage(handedOver.id, mockMe, note(OTHER)),
      mockMessage(space.id, 'inbox-friend', 'hi all'),
    ]
    const seen: string[] = []
    let answers = 0
    await open(
      (text) => seen.push(text.text),
      () => (answers += 1),
    )
    for (let i = 0; i < 5; i += 1) await new Promise((resolve) => setTimeout(resolve, 0))
    expect(seen).toEqual(['hi all'])
    // Another device's note is answered (it cannot read the notes sent before it joined); this phone's own is not.
    expect(answers).toBe(1)
  })
})

describe('revoking one device', () => {
  it('closes its installation with the recovery key and takes its identity out of the inbox', async () => {
    const session = await open()
    await session.revokeDevice?.(
      { address: mockRecoveryAddress, privateKey: new Uint8Array(32) },
      { address: '0x' + '33'.repeat(20), installation: OTHER },
    )
    expect(mockNet.calls).toEqual([`revoke ${OTHER}`, `remove 0x${'33'.repeat(20)}`])
  })

  it('never takes out this phone’s or the recovery identity, and never revokes this phone', async () => {
    const session = await open()
    await session.revokeDevice?.(
      { address: mockRecoveryAddress, privateKey: new Uint8Array(32) },
      { address: mockPhoneAddress, installation: OTHER },
    )
    await session.revokeDevice?.(
      { address: mockRecoveryAddress, privateKey: new Uint8Array(32) },
      { address: mockRecoveryAddress, installation: OTHER },
    )
    expect(mockNet.calls).toEqual([`revoke ${OTHER}`])
    await expect(
      session.revokeDevice?.(
        { address: mockRecoveryAddress, privateKey: new Uint8Array(32) },
        { address: null, installation: mockMine },
      ),
    ).rejects.toThrow()
  })

  // A device that never wrote its note: its identity is not known, so every identity no other open device names
  // leaves with it.
  const NAMED = '0x' + '44'.repeat(20)
  const UNNAMED = '0x' + '55'.repeat(20)
  const GONE_NOTE = '0x' + '66'.repeat(20)
  const LOOSE = 'cc'.repeat(32)
  function looseInbox() {
    const own = devicesGroup()
    own.messages.push(
      mockMessage(own.id, mockMe, note(OTHER, { address: NAMED })),
      mockMessage(own.id, mockMe, note('dd'.repeat(32), { address: GONE_NOTE })),
    )
    mockNet.installations = [mockMine, OTHER, LOOSE]
    mockNet.identities = [mockPhoneAddress, mockRecoveryAddress, NAMED, UNNAMED, GONE_NOTE]
  }

  it('takes out every identity no open device’s note names when the device has no note', async () => {
    looseInbox()
    const session = await open()
    await session.revokeDevice?.(
      { address: mockRecoveryAddress, privateKey: new Uint8Array(32) },
      { address: null, installation: LOOSE },
    )
    expect(mockNet.calls).toEqual([`revoke ${LOOSE}`, `remove ${UNNAMED}`, `remove ${GONE_NOTE}`])
  })

  it('takes the identities out for a key whose installation never came, too', async () => {
    looseInbox()
    const session = await open()
    await session.revokeDevice?.(
      { address: mockRecoveryAddress, privateKey: new Uint8Array(32) },
      { address: null, installation: null },
    )
    expect(mockNet.calls).toEqual([`remove ${UNNAMED}`, `remove ${GONE_NOTE}`])
  })

  it('takes out nothing on notes it could not sync: the revoke stops and is run again', async () => {
    looseInbox()
    const session = await open()
    mockNet.offline = true
    await expect(
      session.revokeDevice?.(
        { address: mockRecoveryAddress, privateKey: new Uint8Array(32) },
        { address: null, installation: null },
      ),
    ).rejects.toThrow('offline')
    expect(mockNet.calls.filter((call) => call.startsWith('remove'))).toEqual([])
  })
})

describe('the chats after a revoke', () => {
  const recovery = { address: mockRecoveryAddress, privateKey: new Uint8Array(32) }

  /** What the phone keeps of the clean-up, with each write in the order of the calls. */
  function kept(start: RevokedCleanup | null = null) {
    const state = { list: start }
    const memoryOf = () => ({
      devices: { add: () => undefined, read: () => null, remove: () => undefined },
      held: { drop: () => undefined, list: () => [], put: () => undefined },
      revoked: {
        read: () => state.list,
        write: (next: RevokedCleanup | null) => {
          state.list = next
          mockNet.calls.push(next ? `list ${next.chats?.join(' ') ?? 'unread'}` : 'list done')
        },
      },
    })
    return { memoryOf, state }
  }

  it('writes down every accepted chat before the device is revoked: a stopped app goes on with them', async () => {
    mockNet.dms = { 'dm-1': ['dm-1-twin'], 'dm-2': [] }
    devicesGroup()
    const { memoryOf, state } = kept()
    const session = await open(undefined, undefined, memoryOf)
    await session.revokeDevice?.(recovery, { address: '0x' + '33'.repeat(20), installation: OTHER })
    const all = 'list dm-1-twin dm-1 dm-2 g-devices'
    expect(mockNet.calls).toEqual([all, `revoke ${OTHER}`, `remove 0x${'33'.repeat(20)}`, all])
    expect(state.list?.devices).toEqual([OTHER])
  })

  it('cleans every chat even when their list could not be read at the revoke', async () => {
    mockNet.dms = { 'dm-1': [] }
    const { memoryOf, state } = kept()
    const session = await open(undefined, undefined, memoryOf)
    mockNet.listFails = 1
    await session.revokeDevice?.(recovery, { address: null, installation: OTHER }).catch(() => undefined)
    void session.disconnect?.()
    expect(state.list?.chats).toBeNull()
    // The next start, six seconds later: the pass reads the list itself.
    state.list = { ...state.list!, at: Date.now() - 6_000 }
    await open(undefined, undefined, memoryOf)
    for (let i = 0; i < 20 && state.list; i += 1) await new Promise((resolve) => setTimeout(resolve, 0))
    expect(mockNet.calls.slice(-3)).toEqual(['list dm-1', 'receipt dm-1', 'list done'])
  })

  it('goes on at the next start with the chats that are left', async () => {
    mockNet.installations = [mockMine]
    const { memoryOf, state } = kept({ at: Date.now() - 60_000, chats: ['dm-2'], devices: [OTHER] })
    await open(undefined, undefined, memoryOf)
    for (let i = 0; i < 20 && state.list; i += 1) await new Promise((resolve) => setTimeout(resolve, 0))
    expect(mockNet.calls).toEqual(['receipt dm-2', 'list done'])
  })

  /** Lets the pass that is already running go as far as it can. */
  async function settle(done: () => boolean = () => false) {
    for (let i = 0; i < 20 && !done(); i += 1) await new Promise((resolve) => setTimeout(resolve, 0))
  }

  it.each([
    ['one device', { address: null, installation: OTHER }],
    ['every other device', null],
  ])('after a revoke of %s starts by itself, with the app left open', async (_, target) => {
    mockNet.dms = { 'dm-1': [] }
    const { memoryOf, state } = kept()
    const session = await open(undefined, undefined, memoryOf)
    jest.useFakeTimers()
    try {
      await (target ? session.revokeDevice?.(recovery, target) : session.revokeOtherDevices?.(recovery))
      expect(mockNet.calls.filter((call) => /^(list|revoke)/.test(call))).toEqual([
        'list dm-1',
        `revoke ${OTHER}`,
        'list dm-1',
      ])
      expect(mockNet.calls).not.toContain('receipt dm-1')
      await jest.advanceTimersByTimeAsync(6_000)
      expect(mockNet.calls.slice(-2)).toEqual(['receipt dm-1', 'list done'])
      expect(state.list).toBeNull()
    } finally {
      jest.useRealTimers()
    }
  })

  it('goes on when the app comes back to the front', async () => {
    mockNet.installations = [mockMine]
    const { memoryOf, state } = kept()
    const session = await open(undefined, undefined, memoryOf)
    session.pause?.()
    state.list = { at: Date.now() - 60_000, chats: ['dm-2'], devices: [OTHER] }
    session.resume?.()
    await settle(() => state.list === null)
    expect(mockNet.calls).toEqual(['receipt dm-2', 'list done'])
  })

  it('keeps the devices of a revoke before this one on the list', async () => {
    mockNet.dms = { 'dm-1': [] }
    const { memoryOf, state } = kept({ at: Date.now(), chats: ['dm-1'], devices: ['earlier'] })
    const session = await open(undefined, undefined, memoryOf)
    await session.revokeDevice?.(recovery, { address: null, installation: OTHER }).catch(() => undefined)
    expect(state.list?.devices).toEqual(['earlier', OTHER])
  })

  it('writes to no chat and no group the person no longer accepts, and takes them off the list', async () => {
    const group = devicesGroup([mockMe, 'inbox-friend'])
    mockNet.denied = ['dm-2', group.id]
    mockNet.installations = [mockMine]
    const { memoryOf, state } = kept({ at: Date.now() - 60_000, chats: ['dm-2', group.id], devices: [OTHER] })
    await open(undefined, undefined, memoryOf)
    await settle(() => state.list === null)
    expect(state.list).toBeNull()
    expect(mockNet.calls.filter((call) => !call.startsWith('list'))).toEqual([])
  })

  it('cleans a chat between the person’s own writes there, never amid them', async () => {
    mockNet.installations = [mockMine]
    let release!: () => void
    mockNet.receiptWaits = new Promise((resolve) => {
      release = resolve
    })
    const { memoryOf, state } = kept({ at: Date.now() - 60_000, chats: ['dm-1'], devices: [OTHER] })
    const session = await open(undefined, undefined, memoryOf)
    await settle(() => mockNet.calls.includes('receipt dm-1'))
    const text = session.sendText('inbox-friend', 'hi')
    await settle()
    expect(mockNet.calls).toEqual(['receipt dm-1'])
    release()
    await text
    await settle(() => state.list === null)
    expect(mockNet.calls.slice().sort()).toEqual(['list done', 'receipt dm-1', 'text hi'])
  })
})
