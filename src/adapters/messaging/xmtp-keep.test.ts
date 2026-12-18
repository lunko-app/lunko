import { beforeEach, describe, expect, it, jest } from '@jest/globals'

import { type ChatDevicesMemory, GONE_SURE_MS, type HeldText, type HeldTexts } from './new-devices'
import type { RevokedCleanupMemory } from './revoked-devices'
import { connectMessaging } from './xmtp'

// The order of calls on the fake chat; the devices the network knows for the chat's inboxes; the phone's messages.
const mockCalls: string[] = []
const mockNetwork = { createdNs: [100n] as bigint[], whileAsked: () => undefined as void }
const mockMessages = new Map<
  string,
  { text: string; status: 'unpublished' | 'published'; ns?: bigint; from?: string }
>()
const mockKept = { count: 0 }

jest.mock('@xmtp/react-native-sdk', () => {
  const keep = (text: string) => {
    mockKept.count += 1
    const id = `kept-${mockKept.count}`
    mockMessages.set(id, { status: 'unpublished', text })
    return id
  }
  const dm = {
    createdAt: { ns: 50n },
    deleteMessage: async (id: string) => {
      mockCalls.push(`cancel ${mockMessages.get(id)?.text}`)
      mockMessages.delete(id)
      return id
    },
    id: 'dm-1',
    messageRecoveryPage: async () => ({
      hasMore: false,
      lastPosition: null,
      messages: [...mockMessages]
        .filter(([, message]) => message.status === 'unpublished')
        .map(([id, message]) => ({
          content: { kind: 'text', value: message.text },
          conversationId: 'dm-1',
          deliveryStatus: message.status,
          id,
          senderInboxId: message.from ?? 'inbox-me',
          sentAt: { ns: message.ns ?? 1_000_000n },
        })),
    }),
    messages: async () => [{ sentAt: { ns: 500n } }],
    peerInboxId: async () => 'inbox-marta',
    prepareMessage: async (encoded: { text: string }) => {
      mockCalls.push(`keep ${encoded.text}`)
      return keep(encoded.text)
    },
    publishMessage: async (id: string) => {
      mockCalls.push(`publish ${mockMessages.get(id)?.text}`)
      const message = mockMessages.get(id)
      if (message) message.status = 'published'
    },
    sendReadReceipt: async () => {
      mockCalls.push('receipt')
      return 'receipt-1'
    },
    sendText: async (text: string) => {
      mockCalls.push(`send ${text}`)
      return 'sent-1'
    },
  }
  return {
    Client: {
      create: async () => ({
        conversations: {
          createDm: async () => dm,
          listDms: async () => [dm],
          getMessageById: async (id: string) => {
            const message = mockMessages.get(id)
            return message
              ? {
                  content: { kind: 'text', value: message.text },
                  conversationId: 'dm-1',
                  deliveryStatus: message.status,
                  id,
                  senderInboxId: 'inbox-me',
                  sentAt: { ns: 1_000_000n },
                }
              : undefined
          },
          streamAllMessages: () => ({ end: async () => undefined, onValue: () => new Promise(() => undefined) }),
        },
        inboxId: 'inbox-me',
        inboxStates: async (ids: string[], refresh: boolean) => {
          mockCalls.push(`devices of ${ids.join(',')}${refresh ? ' from the network' : ''}`)
          mockNetwork.whileAsked()
          return [
            { inboxId: 'inbox-me', installations: [{ createdAt: { ns: 900n }, id: 'this-phone' }] },
            {
              inboxId: 'inbox-marta',
              installations: mockNetwork.createdNs.map((ns, at) => ({ createdAt: { ns }, id: `marta-${at}` })),
            },
          ]
        },
        installationId: 'this-phone',
      }),
    },
    encodeText: (text: string) => ({ text }),
    generateInboxId: () => 'inbox-me',
    LocalSigningKey: { fromHex: () => ({}) },
    Timestamp: function Timestamp(this: { ns: bigint }, mockNs: bigint) {
      this.ns = mockNs
    },
  }
})
jest.mock('expo-secure-store', () => ({
  getItemAsync: async (key: string) =>
    key === 'messaging.opened-inbox' ? null : key === 'messaging.database-key' ? 'ab'.repeat(32) : 'cd'.repeat(32),
  setItemAsync: async () => undefined,
}))
jest.mock('expo-file-system', () => ({ Directory: class {}, Paths: { document: {} } }))

/** What the phone keeps for the check, in memory; `seen` writes down the held texts at each hello. */
function phoneMemory(texts: HeldText[] = []) {
  const devices = new Map<string, Set<string>>()
  let list = [...texts]
  const memory: { devices: ChatDevicesMemory; held: HeldTexts; revoked: RevokedCleanupMemory } = {
    devices: {
      add: (chatId, ids) => void devices.set(chatId, new Set([...(devices.get(chatId) ?? []), ...ids])),
      read: (chatId) => devices.get(chatId) ?? null,
      remove: (chatId, ids) => ids.forEach((id) => devices.get(chatId)?.delete(id)),
    },
    held: {
      drop: (id) => void (list = list.filter((text) => text.id !== id)),
      list: () => list,
      put: (text) => void (list = [...list, text]),
    },
    revoked: { read: () => null, write: () => undefined },
  }
  return { devices, held: () => list.map((text) => `${text.id} ${text.text}`), memory }
}

async function openSession(
  newDeviceHello?: (peer: string) => string | null,
  memory?: { devices: ChatDevicesMemory; held: HeldTexts; revoked: RevokedCleanupMemory },
) {
  return connectMessaging({
    getToken: async () => ({ expiresAt: '2030-01-01T00:00:00Z', token: 't' }),
    onError: () => undefined,
    onText: () => undefined,
    serverUrl: 'https://xmtp.test',
    ...(newDeviceHello ? { newDeviceHello } : {}),
    ...(memory ? { memoryOf: (inboxId: string) => (inboxId === 'inbox-me' ? memory : phoneMemory().memory) } : {}),
  })
}

/** A device older than the chat's last sent message by more than a day: the chat holds it. */
const OLD = 500n - 25n * 3_600n * 1_000_000_000n

describe('a kept text and a new device in the chat', () => {
  beforeEach(() => {
    mockCalls.length = 0
    mockMessages.clear()
    mockKept.count = 0
    mockNetwork.whileAsked = () => undefined
  })

  it('keeps the text at once, without asking the network', async () => {
    mockNetwork.createdNs = [OLD, 600n]
    const session = await openSession(() => 'hello')

    await expect(session.prepareText?.('inbox-marta', 'hi')).resolves.toBe('kept-1')
    expect(mockCalls).toEqual(['keep hi'])
  })

  it('sends the kept text as it is when the chat holds every device', async () => {
    mockNetwork.createdNs = [OLD]
    const { memory } = phoneMemory()
    memory.devices.add('dm-1', ['marta-0'])
    const session = await openSession(() => 'hello', memory)
    const id = (await session.prepareText?.('inbox-marta', 'hi')) ?? ''
    const heard: string[] = []

    const sent = await session.publishText?.('inbox-marta', id, (again) => heard.push(again))
    expect(sent?.id).toBe(id)
    expect(heard).toEqual([])
    expect(mockCalls).toEqual(['keep hi', 'devices of inbox-me,inbox-marta from the network', 'publish hi'])
  })

  it('cancels the kept text, sends the hello the plain way, and keeps the text again after it', async () => {
    mockNetwork.createdNs = [OLD, 600n]
    const session = await openSession((peer) => `hello for ${peer}`)
    const id = (await session.prepareText?.('inbox-marta', 'hi')) ?? ''
    const heard: string[] = []

    const sent = await session.publishText?.('inbox-marta', id, (again) => heard.push(again))
    expect(mockCalls).toEqual([
      'keep hi',
      'devices of inbox-me,inbox-marta from the network',
      'cancel hi',
      'send hello for inbox-marta',
      'keep hi',
      'publish hi',
    ])
    expect(heard).toEqual(['kept-2'])
    expect(sent).toMatchObject({ id: 'kept-2', text: 'hi' })
    expect(sent).not.toHaveProperty('delivery')
  })

  it('forgets a device that left the inbox, once a plain message surely took it out of the chat', async () => {
    mockNetwork.createdNs = [OLD]
    const { devices, memory } = phoneMemory()
    memory.devices.add('dm-1', ['marta-0', 'revoked'])
    const start = Date.now()
    const clock = jest.spyOn(Date, 'now').mockReturnValue(start)
    const session = await openSession(undefined, memory)
    const send = async (text: string) =>
      session.publishText?.('inbox-marta', (await session.prepareText?.('inbox-marta', text)) ?? '')
    try {
      await send('one')
      expect(devices.get('dm-1')).toContain('revoked')
      clock.mockReturnValue(start + GONE_SURE_MS)
      await send('two')
      expect([...(devices.get('dm-1') ?? [])]).toEqual(['marta-0'])
    } finally {
      clock.mockRestore()
    }
  })

  it('brings a device in once: the next text goes as it is', async () => {
    mockNetwork.createdNs = [OLD, 600n]
    const session = await openSession(() => 'hello')
    await session.publishText?.('inbox-marta', (await session.prepareText?.('inbox-marta', 'one')) ?? '')
    mockCalls.length = 0

    await session.publishText?.('inbox-marta', (await session.prepareText?.('inbox-marta', 'two')) ?? '')
    expect(mockCalls).toEqual(['keep two', 'devices of inbox-me,inbox-marta from the network', 'publish two'])
  })

  it('sends a read receipt first when there is no hello to give', async () => {
    mockNetwork.createdNs = [OLD, 600n]
    const session = await openSession(() => null)
    const id = (await session.prepareText?.('inbox-marta', 'hi')) ?? ''

    await session.publishText?.('inbox-marta', id)
    expect(mockCalls.slice(2)).toEqual(['cancel hi', 'receipt', 'keep hi', 'publish hi'])
  })

  it('never cancels a kept text a sync sends while the network is asked: it stays as it went', async () => {
    mockNetwork.createdNs = [OLD, 600n]
    const session = await openSession(() => 'hello')
    const id = (await session.prepareText?.('inbox-marta', 'hi')) ?? ''
    mockNetwork.whileAsked = () => {
      const message = mockMessages.get(id)
      if (message) message.status = 'published'
    }

    await expect(session.publishText?.('inbox-marta', id)).resolves.toMatchObject({ id, text: 'hi' })
    expect(mockCalls).toEqual(['keep hi', 'devices of inbox-me,inbox-marta from the network'])
  })

  it('holds the text on the phone while the library has no copy of it, and remembers the chat’s devices', async () => {
    mockNetwork.createdNs = [OLD, 600n]
    const phone = phoneMemory()
    const heldAtHello: string[][] = []
    const session = await openSession(() => (heldAtHello.push(phone.held()), 'hello'), phone.memory)
    const id = (await session.prepareText?.('inbox-marta', 'hi')) ?? ''

    await session.publishText?.('inbox-marta', id)
    expect(heldAtHello).toEqual([['kept-1 hi']])
    expect(phone.held()).toEqual([])
    expect([...(phone.devices.get('dm-1') ?? [])].sort()).toEqual(['marta-0', 'marta-1'])
  })

  it('goes by the devices the phone remembers, not by their time', async () => {
    mockNetwork.createdNs = [OLD, OLD]
    const phone = phoneMemory()
    phone.memory.devices.add('dm-1', ['marta-0'])
    const session = await openSession(() => 'hello', phone.memory)
    const id = (await session.prepareText?.('inbox-marta', 'hi')) ?? ''

    await session.publishText?.('inbox-marta', id)
    expect(mockCalls).toContain('send hello')
  })

  it('after a start, keeps again a text it held when the app stopped, and lists it among the unsent', async () => {
    const phone = phoneMemory([{ atMs: Date.now(), id: 'kept-before', peerInboxId: 'inbox-marta', text: 'lost' }])
    const session = await openSession(() => 'hello', phone.memory)

    const unsent = (await session.unsentTexts?.()) ?? []
    expect(mockCalls).toEqual(['keep lost'])
    expect(unsent).toMatchObject([{ delivery: 'sending', fromMe: true, text: 'lost' }])
    expect(phone.held()).toEqual([])
  })

  it('after a start, keeps nothing twice: a held text the library still has, or kept again since it was held', async () => {
    const atMs = 5_000
    const phone = phoneMemory([
      { atMs, id: 'still-there', peerInboxId: 'inbox-marta', text: 'one' },
      { atMs, id: 'kept-before', peerInboxId: 'inbox-marta', text: 'two' },
    ])
    mockMessages.set('still-there', { status: 'unpublished', text: 'one' })
    mockMessages.set('two-again', { ns: BigInt(atMs) * 1_000_000n + 1n, status: 'unpublished', text: 'two' })
    const session = await openSession(() => 'hello', phone.memory)

    const unsent = (await session.unsentTexts?.()) ?? []
    expect(mockCalls).toEqual([])
    expect(unsent.map((text) => text.text).sort()).toEqual(['one', 'two'])
    expect(phone.held()).toEqual([])
  })

  it('after a start, an older text with the same words is not the held one: the held text is kept again', async () => {
    const atMs = 5_000
    const phone = phoneMemory([{ atMs, id: 'kept-before', peerInboxId: 'inbox-marta', text: 'ok' }])
    mockMessages.set('an-earlier-ok', { ns: BigInt(atMs) * 1_000_000n - 1n, status: 'unpublished', text: 'ok' })
    const session = await openSession(() => 'hello', phone.memory)

    await session.unsentTexts?.()
    expect(mockCalls).toEqual(['keep ok'])
  })

  it('after a start, the same words from the other person are not the held text: it is kept again', async () => {
    const atMs = 5_000
    const phone = phoneMemory([{ atMs, id: 'kept-before', peerInboxId: 'inbox-marta', text: 'ok' }])
    mockMessages.set('her-ok', {
      from: 'inbox-marta',
      ns: BigInt(atMs) * 1_000_000n + 1n,
      status: 'unpublished',
      text: 'ok',
    })
    const session = await openSession(() => 'hello', phone.memory)

    await session.unsentTexts?.()
    expect(mockCalls).toEqual(['keep ok'])
  })

  it('reading the unsent texts during a send of this run leaves its held text alone', async () => {
    mockNetwork.createdNs = [OLD, 600n]
    const phone = phoneMemory()
    let reading: Promise<unknown> = Promise.resolve()
    const session = await openSession(() => {
      reading = session.unsentTexts?.() ?? Promise.resolve()
      return 'hello'
    }, phone.memory)
    const id = (await session.prepareText?.('inbox-marta', 'hi')) ?? ''

    await session.publishText?.('inbox-marta', id)
    await reading
    expect(mockCalls.filter((call) => call === 'keep hi')).toHaveLength(2)
  })

  it('never cancels a kept text a sync already sent', async () => {
    mockNetwork.createdNs = [OLD, 600n]
    const session = await openSession(() => 'hello')
    const id = (await session.prepareText?.('inbox-marta', 'hi')) ?? ''
    const message = mockMessages.get(id)
    if (message) message.status = 'published'

    await expect(session.publishText?.('inbox-marta', id)).resolves.toMatchObject({ id, text: 'hi' })
    expect(mockCalls).toEqual(['keep hi'])
  })
})
