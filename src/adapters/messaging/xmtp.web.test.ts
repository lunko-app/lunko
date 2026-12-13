import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { beforeEach, describe, expect, it, jest } from '@jest/globals'
import type { Client, LocalSigningKey } from '@xmtp/browser-sdk'

import type { MessagingOptions, MessagingText } from './port'

// Contract tests of the web adapter against a stand-in for @xmtp/browser-sdk. connectMessaging
// must refuse on a computer, because the SDK's database cannot be encrypted; the session over a
// client (the seam an encrypted database will use) must give the screens what the phone gives.

type FakeMessage = {
  content: { kind: string; value: string }
  conversationId: string
  id: string
  senderInboxId: string
  sentAt: { ns: bigint }
}

const mock = {
  adminEnd: jest.fn(async () => undefined),
  buildCalls: [] as unknown[][],
  clearAll: jest.fn(async () => undefined),
  clientEnd: jest.fn(async () => undefined),
  createCalls: [] as unknown[][],
  createFails: false,
  denied: new Set<string>(),
  dms: [] as { id: string; peer: string; messages: FakeMessage[] }[],
  generated: 0,
  onValue: null as ((message: FakeMessage) => Promise<void>) | null,
  revoke: jest.fn(async () => undefined),
  secrets: new Map<string, string>(),
  streamEnd: null as (() => void) | null,
}

function mockDm(dm: (typeof mock.dms)[number]) {
  return {
    createdAt: { ns: 1_000_000n },
    id: dm.id,
    messages: async () => [...dm.messages].reverse(),
    peerInboxId: async () => dm.peer,
    sendText: async (text: string) => {
      dm.messages.push(mockMessage(dm.id, 'own-inbox', text))
      return `sent-${dm.messages.length}`
    },
    state: async () => ({ consentState: 'allowed' }),
    sync: async () => undefined,
    updateConsentState: async () => undefined,
  }
}

function mockMessage(conversationId: string, sender: string, text: string, kind = 'text'): FakeMessage {
  return {
    content: { kind, value: text },
    conversationId,
    id: `${conversationId}-${text}`,
    senderInboxId: sender,
    sentAt: { ns: 5_000_000n },
  }
}

class MockSigningKey {
  constructor(readonly hex: string) {}
  static async fromHex(hex: string) {
    return new MockSigningKey(hex)
  }
  async toHex() {
    return this.hex
  }
  async identity() {
    return { identifier: `0x${this.hex.slice(0, 40)}`, kind: 'ethereum' }
  }
  async sign({ text }: { text: string }) {
    return { kind: 'ecdsa', value: new TextEncoder().encode(`signed:${text}`) }
  }
}

function mockClient() {
  return {
    conversations: {
      createDm: async (peer: string) => {
        let dm = mock.dms.find((item) => item.peer === peer)
        if (!dm) {
          dm = { id: `dm-${peer}`, messages: [], peer }
          mock.dms.push(dm)
        }
        return mockDm(dm)
      },
      getById: async (id: string) => {
        const dm = mock.dms.find((item) => item.id === id)
        return dm ? mockDm(dm) : null
      },
      getDmByInboxId: async (peer: string) => {
        const dm = mock.dms.find((item) => item.peer === peer)
        return dm ? mockDm(dm) : null
      },
      listDms: async () => mock.dms.map(mockDm),
      listGroups: async () => [],
      streamAllMessages: () => ({
        end: async () => mock.streamEnd?.(),
        onValue: (callback: (message: FakeMessage) => Promise<void>) => {
          mock.onValue = callback
          return new Promise<void>((resolve) => {
            mock.streamEnd = resolve
          })
        },
      }),
      syncAll: async () => undefined,
    },
    end: mock.clientEnd,
    inboxId: 'own-inbox',
    installationId: 'installation-1',
    preferences: {
      consentState: async ({ inboxId }: { inboxId: string }) => (mock.denied.has(inboxId) ? 'denied' : 'allowed'),
      setConsentStates: async (records: { entity: { inboxId: string }; state: string }[]) => {
        for (const record of records) {
          if (record.state === 'denied') mock.denied.add(record.entity.inboxId)
          else mock.denied.delete(record.entity.inboxId)
        }
      },
    },
    revokeInstallations: mock.revoke,
  }
}

jest.mock(
  '@xmtp/browser-sdk',
  () => ({
    Client: {
      build: async (...args: unknown[]) => {
        mock.buildCalls.push(args)
        return mockClient()
      },
      create: async (...args: unknown[]) => {
        mock.createCalls.push(args)
        if (mock.createFails) throw new Error('no network')
        return mockClient()
      },
    },
    generateInboxId: (identity: { identifier: string }) => `inbox-of-${identity.identifier}`,
    generateKeys: async () => {
      mock.generated += 1
      return new MockSigningKey('ab'.repeat(32))
    },
    LocalSigningKey: MockSigningKey,
    Storage: { admin: async () => ({ clearAll: mock.clearAll, end: mock.adminEnd }) },
  }),
  { virtual: true },
)

jest.mock('@/adapters/storage/local-store', () => ({
  platformSecureKV: () => ({
    deleteItem: async (key: string) => {
      mock.secrets.delete(key)
    },
    getItem: async (key: string) => mock.secrets.get(key) ?? null,
    setItem: async (key: string, value: string) => {
      mock.secrets.set(key, value)
    },
  }),
}))

// Required after the stand-ins above exist, so the SDK mock never reads them before they are made.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const xmtpWeb = require('./xmtp.web') as typeof import('./xmtp.web')
const { connectMessaging, DATABASE_KEY, forgetMessagingKeys, IDENTITY_KEY, MessagingDatabaseNotEncryptedError } =
  xmtpWeb

function options(onText: (text: MessagingText) => void = () => undefined): MessagingOptions {
  return {
    getToken: async () => ({ expiresAt: '2026-12-13T10:00:00.000Z', token: 'edge-token' }),
    onError: () => undefined,
    onText,
    serverUrl: 'https://messaging.example',
  }
}

/** A session over the stand-in client, as a client with an encrypted database would give it. */
function openSession(onText?: (text: MessagingText) => void) {
  mock.secrets.set(IDENTITY_KEY, 'ab'.repeat(32))
  return xmtpWeb.sessionOverClient(
    mockClient() as unknown as Client,
    new MockSigningKey('ab'.repeat(32)) as unknown as LocalSigningKey,
    options(onText),
  )
}

beforeEach(() => {
  mock.buildCalls = []
  mock.createCalls = []
  mock.createFails = false
  mock.denied = new Set()
  mock.dms = []
  mock.generated = 0
  mock.onValue = null
  mock.secrets = new Map()
  mock.streamEnd = null
  jest.clearAllMocks()
})

describe('the web messaging adapter', () => {
  it('exports every name the messaging index takes from the phone adapter', () => {
    const index = readFileSync(join(__dirname, 'index.ts'), 'utf8')
    const line = /export\s*\{([^}]+)\}\s*from\s*'\.\/xmtp'/.exec(index)
    expect(line).not.toBeNull()
    const names = (line?.[1] ?? '')
      .split(',')
      .map((name) => name.trim())
      .filter(Boolean)
    expect(names.length).toBeGreaterThan(0)
    const web: Record<string, unknown> = { connectMessaging, forgetMessagingKeys }
    for (const name of names) expect(typeof web[name]).toBe('function')
  })

  it('refuses to open chats on a computer, before any key, database or request is made', async () => {
    const getToken = jest.fn(async () => ({ expiresAt: '2026-12-13T10:00:00.000Z', token: 'edge-token' }))
    const refused = connectMessaging({ ...options(), getToken })
    await expect(refused).rejects.toBeInstanceOf(MessagingDatabaseNotEncryptedError)
    expect(mock.createCalls).toHaveLength(0)
    expect(mock.buildCalls).toHaveLength(0)
    expect(mock.generated).toBe(0)
    expect(mock.secrets.size).toBe(0)
    expect(getToken).not.toHaveBeenCalled()
    expect(mock.clearAll).not.toHaveBeenCalled()
  })

  it('has no way left to open the SDK database: no client is created or built in this file', () => {
    const source = readFileSync(join(__dirname, 'xmtp.web.ts'), 'utf8').replace(/\/\/.*$|\/\*[\s\S]*?\*\//gm, '')
    expect(source).not.toMatch(/Client\.(create|build)\b/)
    expect(source).not.toMatch(/\blocation\s*:/)
    expect(source).not.toMatch(/\bgenerateKeys\b/)
  })

  it('sends, reads history and hides a blocked person everywhere', async () => {
    const received: MessagingText[] = []
    const session = openSession((text) => received.push(text))
    await session.sendText('peer-a', 'hello')
    expect((await session.history('peer-a')).map((text) => text.text)).toEqual(['hello'])

    mock.dms.push({ id: 'dm-peer-b', messages: [mockMessage('dm-peer-b', 'peer-b', 'hi there')], peer: 'peer-b' })
    expect((await session.chats()).map((chat) => chat.peerInboxId).sort()).toEqual(['peer-a', 'peer-b'])

    await mock.onValue?.(mockMessage('dm-peer-b', 'peer-b', 'live text'))
    await mock.onValue?.(mockMessage('dm-peer-b', 'peer-b', 'a reaction', 'reaction'))
    expect(received.map((text) => text.text)).toEqual(['live text'])

    await session.block('peer-b')
    expect(await session.isBlocked('peer-b')).toBe(true)
    expect((await session.chats()).map((chat) => chat.peerInboxId)).toEqual(['peer-a'])
    await mock.onValue?.(mockMessage('dm-peer-b', 'peer-b', 'after block'))
    expect(received.map((text) => text.text)).toEqual(['live text'])
    expect(await session.blocked()).toEqual(['peer-b'])

    await session.unblock('peer-b')
    expect(await session.isBlocked('peer-b')).toBe(false)
    await session.disconnect()
  })

  it('erase leaves the inbox, clears the browser storage and forgets the keys', async () => {
    const session = openSession()
    // A database key should never be on a computer; erase still wipes one, should it be there.
    mock.secrets.set(DATABASE_KEY, 'cd'.repeat(32))
    await session.erase()
    expect(mock.revoke).toHaveBeenCalledTimes(1)
    expect(mock.clientEnd).toHaveBeenCalled()
    expect(mock.clearAll).toHaveBeenCalledTimes(1)
    expect(mock.adminEnd).toHaveBeenCalledTimes(1)
    expect(mock.secrets.size).toBe(0)
  })

  it('signs with the messaging identity, never with a wallet', async () => {
    const session = openSession()
    const signature = await session.signWithIdentity('link @name')
    expect(new TextDecoder().decode(signature)).toBe('signed:link @name')
    await session.disconnect()
  })
})
