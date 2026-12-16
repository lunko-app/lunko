import { afterAll, beforeAll, beforeEach, describe, expect, it, jest } from '@jest/globals'
import { webcrypto } from 'node:crypto'

import {
  checkTypedKey,
  hasUnfinishedReplace,
  moveToRecoveryKey,
  recoveryKeyInProgress,
  recoveryKeyState,
  replaceRecoveryKey,
  restoreWithRecoveryKey,
  resumeUnfinishedReplace,
  revokeAllOtherDevices,
  setUpNewAccountKey,
} from './account-recovery'
import * as deviceKeys from './device-key'
import * as edgeDevices from './edge-devices'
import { adoptDeviceKey, type DeviceKey, deviceKeyFromSeed, forgetDeviceKey, peekDeviceKey } from './device-key'
import { bindInbox, checkInboxOf, claimHandle, deleteAccountOnEdge, EdgeError } from './edge-account'
import { identity, inboxIdOf, nodeFetch, startEdge } from './edge-contract-helpers'
import { joinByLink, LinkNotFinishedError, linkScannedDevice, waitForLinkText } from './device-link'
import { listDevicesOnEdge, readOffer, restoreOnEdge } from './edge-devices'
import { readOwnDevices, revokeOwnDevice } from './own-devices'
import { restoreAccount } from './recovery-key'
import { readMove, readOpenRecoveryKey, readRecoveryRecord } from './recovery-store'
import type { InboxDevices, OwnDeviceNote, RecoveryIdentity } from '@/adapters/messaging/port'
import { deviceSubject } from '@/features/account/util/device-subject'
import { encodeLinkQr, linkMac } from '@/features/account/util/link-qr'
import { encodeRecoveryCode } from '@/features/account/util/recovery-code'
import { encodeRecoveryKey, newRecoveryKey } from '@/features/account/util/recovery-key-code'
import { deriveRecoveryKeys } from '@/features/account/util/recovery-keys'
import { isInboxLinked, markInboxLinked } from '@/features/messaging/data-access/inbox-binding'

// The recovery flows of 1.3.0 against the real Lunko Edge of server/edge (its own Node process, memory stores),
// with the messaging network replaced by a record of what the phone asked of it: the device key, the recovery
// key and every text the phone signs meet the server's own checks.

const mockSecure = new Map<string, string>()
jest.mock('expo-secure-store', () => ({
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'when-unlocked-this-device-only',
  canUseBiometricAuthentication: () => false,
  deleteItemAsync: async (key: string) => void mockSecure.delete(key),
  getItemAsync: async (key: string) => mockSecure.get(key) ?? null,
  setItemAsync: async (key: string, value: string) => void mockSecure.set(key, value),
}))
jest.mock('@/core/config', () => ({
  get EDGE_URL() {
    return (globalThis as { edgeUrl?: string }).edgeUrl
  },
  XMTP_URL: 'http://messaging.invalid',
}))
jest.mock('react-native-mmkv', () => ({
  createMMKV: () => ({
    clearAll: () => undefined,
    getString: () => undefined,
    remove: () => undefined,
    set: () => undefined,
  }),
}))
jest.mock('@/features/lock/data-access/lock-store', () => ({ appLock: () => ({ isOn: () => false }) }))
jest.mock('@/features/lock/data-access/lock-gate', () => ({ requireUnlock: async () => true }))
jest.mock('@/features/account/data-access/account-store', () => ({ $account: { get: () => ({ status: 'new' }) } }))

/** The messaging network as the phone sees it: one inbox, and what the phone asked it to do. */
const mockNetwork = {
  /** The inbox the shared session opens (this phone's). */
  inboxId: '',
  /** This phone's messaging identity: it signs for the session. */
  phone: null as null | { inboxId: string; sign(text: string): Promise<Uint8Array> },
  calls: [] as string[],
  /** The inbox's recovery identity, by address. */
  recovery: '' as string,
  /** The inbox each recovery identity guards: the one a client of that key opens. */
  guards: {} as Record<string, string>,
  /** The inbox's installations and the notes in the hidden group of own devices, as the list reads them. */
  installations: [] as InboxDevices['installations'][number][],
  notes: [] as OwnDeviceNote[],
  /** A phone joining by QR: its messaging identity, and the signature the account's device applied. */
  joining: null as null | { address: string; privateKey: Uint8Array },
  linked: null as string | null,
}
jest.mock('@/features/messaging/data-access/shared-messaging', () => ({
  makeInboxWithRecoveryKey: async (recovery: RecoveryIdentity) => {
    mockNetwork.calls.push(`make ${recovery.address}`)
    // This phone's identity makes a new account's inbox; the key's identity becomes its recovery identity.
    const phone =
      mockNetwork.phone ??
      (jest.requireActual('./edge-contract-helpers') as typeof import('./edge-contract-helpers')).identity()
    mockNetwork.phone = phone
    mockNetwork.inboxId = phone.inboxId
    mockNetwork.recovery = recovery.address
    mockNetwork.guards[recovery.address] = mockNetwork.inboxId
    return mockNetwork.inboxId
  },
  openInboxWithRecoveryKey: async (recovery: RecoveryIdentity, expected: string | null) => {
    mockNetwork.calls.push(`open ${recovery.address} ${expected ?? 'guarded'}`)
    // On a new phone: the inbox the account binds, or with null the inbox the key guards. A key that guards none
    // opens nothing (recovery-inbox.ts: no client of it is made, so no new inbox either).
    const inboxId = expected ?? mockNetwork.guards[recovery.address]
    if (inboxId === undefined) {
      throw Object.assign(new Error('the recovery key opens no inbox'), { code: 'key_opens_no_inbox' })
    }
    mockNetwork.inboxId = inboxId
    mockNetwork.recovery = recovery.address
    mockNetwork.guards[recovery.address] = inboxId
    return inboxId
  },
  openSharedMessaging: async () => ({
    adoptRecoveryIdentity: async (recovery: RecoveryIdentity) => {
      mockNetwork.calls.push(`adopt ${recovery.address}`)
      mockNetwork.recovery = recovery.address
      mockNetwork.guards[recovery.address] = mockNetwork.inboxId
    },
    get inboxId() {
      return mockNetwork.inboxId
    },
    replaceRecoveryIdentity: async (from: RecoveryIdentity, to: RecoveryIdentity) => {
      mockNetwork.calls.push(`replace ${from.address} ${to.address}`)
      mockNetwork.recovery = to.address
      delete mockNetwork.guards[from.address]
      mockNetwork.guards[to.address] = mockNetwork.inboxId
    },
    revokeOtherDevices: async (recovery: RecoveryIdentity) => void mockNetwork.calls.push(`revoke ${recovery.address}`),
    inboxDevices: async (): Promise<InboxDevices> => ({
      installations: mockNetwork.installations,
      recoveryAddress: mockNetwork.recovery,
      recoveryIsThisPhone: false,
    }),
    ownDevices: async () => mockNetwork.notes,
    announceDevice: async (note: { subject: string; name: string }) =>
      void mockNetwork.calls.push(`announce ${note.subject}`),
    linkDevice: async (address: string) => ({
      finish: async (signatureHex: string) => {
        mockNetwork.calls.push(`link ${address}`)
        mockNetwork.linked = signatureHex
      },
      text: [
        'XMTP : Authenticate to inbox',
        '',
        `Inbox ID: ${mockNetwork.inboxId}`,
        `Current time: ${new Date().toISOString().slice(0, 19)}Z`,
        '',
        '- Link address to inbox',
        `  (Address: ${address})`,
        '',
        'For more info: https://xmtp.org/signatures',
      ].join('\n'),
    }),
    revokeDevice: async (
      recovery: RecoveryIdentity,
      device: { installation: string | null; address: string | null },
    ) => {
      mockNetwork.calls.push(`revoke ${recovery.address} ${device.installation ?? '-'} ${device.address ?? '-'}`)
      mockNetwork.installations = mockNetwork.installations.filter((item) => item.id !== device.installation)
    },
    signWithIdentity: async (text: string) => mockNetwork.phone!.sign(text),
  }),
  linkIdentityAddress: async () => mockNetwork.joining!.address,
  signLinkText: async (text: string) =>
    Buffer.from(
      (jest.requireActual('./edge-contract-helpers') as typeof import('./edge-contract-helpers')).personalSign(
        mockNetwork.joining!.privateKey,
        text,
      ),
    ).toString('hex'),
  waitForLinkedInbox: async (_inboxId: string, until: number) => {
    while (!mockNetwork.linked && Date.now() < until) await new Promise((resolve) => setTimeout(resolve, 50))
    return mockNetwork.linked ? mockNetwork.recovery : null
  },
  signWithRecoveryKey: async (recovery: RecoveryIdentity, text: string) =>
    (jest.requireActual('./edge-contract-helpers') as typeof import('./edge-contract-helpers')).personalSign(
      recovery.privateKey,
      text,
    ),
}))

if (!globalThis.crypto?.subtle) Object.defineProperty(globalThis, 'crypto', { value: webcrypto })

jest.setTimeout(30_000)

let edge: { url: string; stop: () => void }
beforeAll(async () => {
  edge = await startEdge('on')
})
afterAll(() => edge.stop())
beforeEach(async () => {
  globalThis.fetch = nodeFetch as unknown as typeof fetch
  ;(globalThis as { edgeUrl?: string }).edgeUrl = edge.url
  await newPhone()
  mockNetwork.calls = []
  mockNetwork.inboxId = ''
  mockNetwork.phone = null
  mockNetwork.recovery = ''
  mockNetwork.guards = {}
  mockNetwork.installations = []
  mockNetwork.notes = []
  mockNetwork.joining = null
  mockNetwork.linked = null
})

/** Another phone: nothing in its secure store, no device key yet, a messaging identity of its own. */
async function newPhone() {
  await forgetDeviceKey()
  mockSecure.clear()
  mockNetwork.phone = null
}

let counter = 0
const uniqueHandle = () => `ira_${(Date.now() % 100000) + (counter += 1)}`.slice(0, 15)

/** A sign-up on this phone: its device key claims a @name. */
async function signUp() {
  const handle = uniqueHandle()
  const seed = webcrypto.getRandomValues(new Uint8Array(32))
  await adoptDeviceKey(seed, handle)
  expect((await claimHandle(handle)).status).toBe('claimed')
  return { handle, seed }
}

/** An account of 1.1.1–1.2.0: the phone's messaging identity made the inbox, and Edge links it, as then. */
async function accountOf12() {
  const account = await signUp()
  const phone = identity()
  mockNetwork.phone = phone
  mockNetwork.inboxId = phone.inboxId
  expect((await bindInbox(account.handle, phone.inboxId, phone.sign)).status).toBe('bound')
  await markInboxLinked(account.handle, phone.inboxId)
  return { ...account, phone }
}

async function codeOf(work: Promise<unknown>): Promise<string> {
  try {
    await work
  } catch (caught) {
    if (caught instanceof EdgeError) return `${caught.status} ${caught.code}`
    throw caught
  }
  throw new Error('no refusal')
}

describe('the recovery key of a new account', () => {
  it('makes the inbox with this phone’s identity, the key guards it, Edge links it and the open key goes', async () => {
    const { handle } = await signUp()
    expect(await recoveryKeyState()).toBe('none')
    const key = await recoveryKeyInProgress()
    // Asked again before it is done, the phone shows the same key.
    expect(await recoveryKeyInProgress()).toEqual(key)
    await setUpNewAccountKey(handle)

    const keys = deriveRecoveryKeys(key)
    expect(mockNetwork.calls).toEqual([`make ${keys.identity.address}`])
    // The inbox is this phone's identity's, never the key's own: «Replace the key» would take the phone with it.
    const inbox = mockNetwork.phone!.inboxId
    expect(inbox).not.toBe(inboxIdOf(keys.identity.address))
    expect(mockNetwork.guards[keys.identity.address]).toBe(inbox)
    expect(await checkInboxOf(handle, inbox)).toBe('bound')
    expect(await isInboxLinked(handle, inbox)).toBe(true)
    expect(await readOpenRecoveryKey()).toBeNull()
    expect(await readRecoveryRecord()).toMatchObject({ address: keys.identity.address, edge: keys.edge.publicKeyHex })
    expect(await recoveryKeyState()).toBe('set')
    expect((await listDevicesOnEdge()).recovery).toBe(true)
  })

  it('checks a typed key against the account’s key on the phone', async () => {
    const { handle } = await signUp()
    const key = await recoveryKeyInProgress()
    await setUpNewAccountKey(handle)
    expect(await checkTypedKey(encodeRecoveryKey(key).toLowerCase())).toBe('match')
    expect(await checkTypedKey(encodeRecoveryKey(newRecoveryKey()))).toBe('other')
    expect(await checkTypedKey(await encodeRecoveryCode(new Uint8Array(32).fill(7)))).toBe('old_code')
    expect(await checkTypedKey('ABCD')).toBe('bad')
  })
})

describe('the move of an account of 1.1.1–1.2.0', () => {
  it('takes the key in messaging first, then hands the account to a new device key: the old code stops working', async () => {
    const { handle, seed } = await accountOf12()
    const old = await deviceKeyFromSeed(seed)
    const key = await recoveryKeyInProgress()
    await moveToRecoveryKey(handle)

    const keys = deriveRecoveryKeys(key)
    expect(mockNetwork.calls).toEqual([`adopt ${keys.identity.address}`])
    const held = await peekDeviceKey()
    expect(held?.publicKeyHex).not.toBe(old.publicKeyHex)
    expect(held?.handle).toBe(handle)
    expect(await codeOf(listDevicesOnEdge(old))).toBe('401 device_revoked')
    expect((await listDevicesOnEdge()).recovery).toBe(true)
    expect(await readMove()).toBeNull()
    expect(await readOpenRecoveryKey()).toBeNull()
    expect(await readRecoveryRecord()).toMatchObject({ edge: keys.edge.publicKeyHex })

    // On another phone the old code now says it was replaced, in plain words.
    await newPhone()
    expect(await restoreAccount(handle, await encodeRecoveryCode(seed))).toEqual({ status: 'moved' })
  })

  it('goes on after a break between Edge and the phone’s new key, asking messaging only once', async () => {
    const { handle, seed } = await accountOf12()
    const old = await deviceKeyFromSeed(seed)
    await recoveryKeyInProgress()
    const adopt = jest.spyOn(deviceKeys, 'adoptDeviceKey').mockRejectedValueOnce(new Error('the app was closed'))
    await expect(moveToRecoveryKey(handle)).rejects.toThrow('the app was closed')
    adopt.mockRestore()
    // Edge moved the account already; the phone still holds the old key and the move's state.
    expect((await peekDeviceKey())?.publicKeyHex).toBe(old.publicKeyHex)
    expect((await readMove())?.messagingDone).toBe(true)

    await moveToRecoveryKey(handle)
    expect(mockNetwork.calls.filter((call) => call.startsWith('adopt'))).toHaveLength(1)
    expect((await peekDeviceKey())?.publicKeyHex).not.toBe(old.publicKeyHex)
    expect((await listDevicesOnEdge()).recovery).toBe(true)
    expect(await readMove()).toBeNull()
  })

  it('links an inbox Edge never linked, with the phone’s identity and the key', async () => {
    const { handle } = await signUp()
    const phone = identity()
    mockNetwork.phone = phone
    mockNetwork.inboxId = phone.inboxId
    await recoveryKeyInProgress()
    await moveToRecoveryKey(handle)
    expect(await checkInboxOf(handle, phone.inboxId)).toBe('bound')
  })
})

describe('a new phone by the key', () => {
  it('joins the account and opens the same inbox; revoking the others locks the old phone out', async () => {
    const { handle, seed, phone } = await accountOf12()
    const key = await recoveryKeyInProgress()
    await moveToRecoveryKey(handle)
    const oldPhoneKey = (await peekDeviceKey())!
    const oldDevice = await deviceKeyFromSeed(oldPhoneKey.seed)
    expect(seed).not.toEqual(oldPhoneKey.seed)

    await newPhone()
    mockNetwork.calls = []
    const restored = await restoreWithRecoveryKey(key, null)
    expect(restored).toMatchObject({ handle, status: 'restored' })
    expect(restored.status === 'restored' && restored.others).toHaveLength(1)
    const keys = deriveRecoveryKeys(key)
    expect(mockNetwork.calls).toEqual([`open ${keys.identity.address} ${phone.inboxId}`])
    expect(await isInboxLinked(handle, phone.inboxId)).toBe(true)
    expect(await readRecoveryRecord()).toMatchObject({ edge: keys.edge.publicKeyHex, saved: false })
    // Asked again (a lost answer), the same.
    expect(await restoreWithRecoveryKey(key, null)).toMatchObject({ handle, status: 'restored' })
    // The list of the other devices is the point of it: a list that did not come is asked once more, and a second
    // miss stops the restore with the error instead of hiding the question.
    const list = jest.spyOn(edgeDevices, 'listDevicesOnEdge').mockRejectedValueOnce(new Error('offline'))
    const again = await restoreWithRecoveryKey(key, null)
    expect(again.status === 'restored' && again.others).toHaveLength(1)
    list.mockRejectedValueOnce(new Error('offline')).mockRejectedValueOnce(new Error('offline'))
    await expect(restoreWithRecoveryKey(key, null)).rejects.toThrow('offline')
    list.mockRestore()

    await revokeAllOtherDevices(key)
    expect(mockNetwork.calls).toContain(`revoke ${keys.identity.address}`)
    expect(await codeOf(listDevicesOnEdge(oldDevice))).toBe('401 device_revoked')
    expect((await listDevicesOnEdge()).devices.filter((item) => item.revokedAt === null)).toHaveLength(1)
  })

  it('lists the old phone by its note and revokes it alone with the key: in the inbox first, then on Edge', async () => {
    const { handle } = await accountOf12()
    const key = await recoveryKeyInProgress()
    await moveToRecoveryKey(handle)
    const oldPhoneKey = (await peekDeviceKey())!
    const oldDevice = await deviceKeyFromSeed(oldPhoneKey.seed)

    await newPhone()
    expect(await restoreWithRecoveryKey(key, null)).toMatchObject({ handle, status: 'restored' })
    const newDevice = await deviceKeys.loadDeviceKey()
    const OLD = '0a'.repeat(32)
    const NEW = '0b'.repeat(32)
    mockNetwork.installations = [
      { createdAt: Date.now() - 600_000, id: OLD, own: false },
      { createdAt: Date.now() - 1000, id: NEW, own: true },
    ]
    const note = (installation: string, subject: string, name: string, seen: string[]): OwnDeviceNote => ({
      address: `0x${installation.slice(0, 2).repeat(20)}`,
      at: Date.now() - 600_000,
      installation,
      name,
      seen,
      subject,
    })
    mockNetwork.notes = [
      note(OLD, deviceSubject(oldDevice.publicKeyHex), 'Seeker', [NEW]),
      note(NEW, deviceSubject(newDevice.publicKeyHex), 'Pixel 8', [OLD]),
    ]
    mockNetwork.calls = []

    const before = await readOwnDevices()
    expect(before.status === 'ready' && before.recovery).toBe(true)
    const [self, old] = before.devices
    expect(self).toMatchObject({ self: true, state: 'active' })
    expect(old).toMatchObject({ closable: true, name: 'Seeker', state: 'active' })

    const keys = deriveRecoveryKeys(key)
    await revokeOwnDevice(old!, key)
    expect(mockNetwork.calls).toContain(`revoke ${keys.identity.address} ${OLD} 0x${'0a'.repeat(20)}`)
    expect(await codeOf(listDevicesOnEdge(oldDevice))).toBe('401 device_revoked')
    const after = await readOwnDevices()
    expect(after.devices[1]).toMatchObject({ closable: false, state: 'revoking' })
    // Run again (a lost answer): nothing left to close, nothing refused.
    await revokeOwnDevice(after.devices[1]!, key)

    // A device Edge knows by its key alone (its installation never came): its identity may be in the inbox all the
    // same, so the inbox is asked to clear it too.
    mockNetwork.calls = []
    await revokeOwnDevice(
      {
        addedAt: null,
        closable: true,
        id: 'loose-0',
        name: '',
        self: false,
        state: 'connecting',
        target: { address: null, installation: null, subject: null },
      },
      key,
    )
    expect(mockNetwork.calls).toEqual([`revoke ${keys.identity.address} - -`])
  })

  it('asks for the @name only after Edge answered that the account was deleted, then links the key’s inbox', async () => {
    const { handle } = await signUp()
    const key = await recoveryKeyInProgress()
    await setUpNewAccountKey(handle)
    const made = mockNetwork.inboxId
    await deleteAccountOnEdge(handle)

    await newPhone()
    expect(await restoreWithRecoveryKey(key, null)).toEqual({ status: 'handle_needed' })
    expect(await restoreWithRecoveryKey(key, 'someone_else')).toEqual({ status: 'not_held' })
    mockNetwork.calls = []
    expect(await restoreWithRecoveryKey(key, handle)).toMatchObject({ handle, status: 'restored' })
    // Edge knows no inbox after a deletion: the key opens the one it guards — the same inbox, not a new one.
    expect(mockNetwork.calls).toEqual([`open ${deriveRecoveryKeys(key).identity.address} guarded`])
    expect(mockNetwork.inboxId).toBe(made)
    expect(await checkInboxOf(handle, made)).toBe('bound')
  })

  it('back after a deletion with a key no inbox holds: «no account», and no inbox is linked to the @name', async () => {
    const { handle } = await signUp()
    const key = await recoveryKeyInProgress()
    await setUpNewAccountKey(handle)
    const made = mockNetwork.inboxId
    await deleteAccountOnEdge(handle)
    // The key's identity left the inbox (as if its adoption had never gone through).
    delete mockNetwork.guards[deriveRecoveryKeys(key).identity.address]

    await newPhone()
    expect(await restoreWithRecoveryKey(key, handle)).toEqual({ status: 'no_account' })
    expect(await checkInboxOf(handle, made)).toBe('not_bound')
  })

  it('says when no account holds the key, and never writes over a phone that has a name of its own', async () => {
    expect(await restoreWithRecoveryKey(newRecoveryKey(), null)).toEqual({ status: 'no_account' })
    const owner = await signUp()
    const key = await recoveryKeyInProgress()
    await setUpNewAccountKey(owner.handle)
    // Another phone already holds an account of its own: the key of @owner never takes its device key.
    await newPhone()
    const other = await signUp()
    expect(await restoreWithRecoveryKey(key, null)).toEqual({ handle: other.handle, status: 'phone_has_name' })
    expect((await peekDeviceKey())?.handle).toBe(other.handle)
  })
})

describe('a device joining by QR', () => {
  async function accountWithKey() {
    const account = await accountOf12()
    await recoveryKeyInProgress()
    await moveToRecoveryKey(account.handle)
    const joining = identity()
    mockNetwork.joining = joining
    const device = await deviceKeyFromSeed(webcrypto.getRandomValues(new Uint8Array(32)))
    const secret = webcrypto.getRandomValues(new Uint8Array(32))
    const qr = {
      address: joining.address,
      edgeKey: device.publicKeyHex,
      expiresAt: Date.now() + 120_000,
      secret,
      type: 'android' as const,
    }
    const offer = { address: joining.address, device, expiresAt: qr.expiresAt, qr: encodeLinkQr(qr), secret }
    return { ...account, device, joining, offer, qr }
  }

  /** The same new device shows a fresh QR: a new secret, the same keys. */
  function freshQr(qr: { address: string; edgeKey: string; secret: Uint8Array; type: 'android' }, device: DeviceKey) {
    const secret = webcrypto.getRandomValues(new Uint8Array(32))
    const next = { ...qr, expiresAt: Date.now() + 120_000, secret }
    return { next, offer: { address: qr.address, device, expiresAt: next.expiresAt, qr: encodeLinkQr(next), secret } }
  }

  it('joins the account on Edge and the inbox, and knows its @name, its inbox and the recovery identity', async () => {
    const { device, handle, joining, offer, phone, qr } = await accountWithKey()
    const linking = linkScannedDevice(qr, () => true)
    const found = await waitForLinkText(offer, () => true)
    expect(found?.inboxId).toBe(phone.inboxId)
    expect(await joinByLink(offer, found!)).toEqual({ handle, inboxId: phone.inboxId })
    expect(await linking).toBe('linked')
    expect(mockNetwork.calls).toContain(`link ${joining.address}`)
    expect(mockNetwork.linked).toMatch(/^[0-9a-f]{130}$/)
    const list = await listDevicesOnEdge(device)
    expect(list.recovery).toBe(true)
    expect(list.devices.find((item) => item.self)).toMatchObject({ revokedAt: null, via: 'qr' })
    expect(await readRecoveryRecord()).toMatchObject({ address: mockNetwork.recovery, saved: false })
    expect(await isInboxLinked(handle, phone.inboxId)).toBe(true)
  })

  it('tries again with a new QR when the account’s device stopped before the inbox took it', async () => {
    const { device, handle, offer, phone, qr } = await accountWithKey()
    // The person leaves the screen on the account's device right after it scanned: nobody applies the answer.
    expect(await linkScannedDevice(qr, () => false)).toBe('expired')
    const found = await waitForLinkText(offer, () => true)
    await expect(joinByLink(offer, found!, Date.now() + 300)).rejects.toBeInstanceOf(LinkNotFinishedError)
    expect((await listDevicesOnEdge(device)).devices.find((item) => item.self)?.via).toBe('qr')
    expect(mockNetwork.linked).toBeNull()

    const again = freshQr(qr, device)
    const linking = linkScannedDevice(again.next, () => true)
    const second = await waitForLinkText(again.offer, () => true)
    expect(await joinByLink(again.offer, second!)).toEqual({ handle, inboxId: phone.inboxId })
    expect(await linking).toBe('linked')
    const listed = (await listDevicesOnEdge(device)).devices.filter((item) => item.self)
    expect(listed).toHaveLength(1)
  })

  it('never signs a text without the QR’s HMAC, nor one for another address', async () => {
    const { offer, qr } = await accountWithKey()
    // Edge (or anyone) leaves a text with a MAC made without the secret: the new device keeps waiting.
    await linkScannedDevice({ ...qr, secret: new Uint8Array(32).fill(1) }, () => false)
    expect(await readOffer(offer.device)).not.toBeNull()
    let rounds = 0
    expect(await waitForLinkText(offer, () => (rounds += 1) <= 2)).toBeNull()
    expect(linkMac(qr.secret, 'x')).not.toBe(linkMac(new Uint8Array(32).fill(1), 'x'))
  })
})

describe('replacing the key', () => {
  it('replaces it in messaging and on Edge: the old key holds nothing any more', async () => {
    const { handle } = await signUp()
    const first = await recoveryKeyInProgress()
    await setUpNewAccountKey(handle)
    const second = await recoveryKeyInProgress()
    expect(second).not.toEqual(first)
    await replaceRecoveryKey(first)

    const [a, b] = [deriveRecoveryKeys(first), deriveRecoveryKeys(second)]
    expect(mockNetwork.calls).toContain(`replace ${a.identity.address} ${b.identity.address}`)
    expect(await readRecoveryRecord()).toMatchObject({ edge: b.edge.publicKeyHex })
    expect(await readOpenRecoveryKey()).toBeNull()
    const someone = await deviceKeyFromSeed(webcrypto.getRandomValues(new Uint8Array(32)))
    expect(await restoreOnEdge(a.edge, someone)).toEqual({ status: 'no_account' })
    expect(await checkTypedKey(encodeRecoveryKey(second))).toBe('match')
    expect(await checkTypedKey(encodeRecoveryKey(first))).toBe('other')
  })

  it('goes on after a break between messaging and Edge, on its own and once', async () => {
    const { handle } = await signUp()
    const first = await recoveryKeyInProgress()
    await setUpNewAccountKey(handle)
    const second = await recoveryKeyInProgress()
    const edge = jest.spyOn(edgeDevices, 'replaceRecoveryOnEdge').mockRejectedValueOnce(new Error('the app was closed'))
    await expect(replaceRecoveryKey(first)).rejects.toThrow('the app was closed')
    edge.mockRestore()
    expect(await hasUnfinishedReplace()).toBe(true)

    // The session start and the key screen may both ask: one run finishes it.
    await Promise.all([resumeUnfinishedReplace(), resumeUnfinishedReplace()])
    const [a, b] = [deriveRecoveryKeys(first), deriveRecoveryKeys(second)]
    expect(await hasUnfinishedReplace()).toBe(false)
    expect(await readOpenRecoveryKey()).toBeNull()
    expect(await readRecoveryRecord()).toMatchObject({ edge: b.edge.publicKeyHex })
    const someone = await deviceKeyFromSeed(webcrypto.getRandomValues(new Uint8Array(32)))
    expect(await restoreOnEdge(a.edge, someone)).toEqual({ status: 'no_account' })
    const replaces = () => mockNetwork.calls.filter((call) => call.startsWith('replace '))
    expect(replaces()).toEqual([
      `replace ${a.identity.address} ${b.identity.address}`,
      `replace ${a.identity.address} ${b.identity.address}`,
    ])
    // Nothing open any more: nothing runs.
    await resumeUnfinishedReplace()
    expect(replaces()).toHaveLength(2)
  })
})
