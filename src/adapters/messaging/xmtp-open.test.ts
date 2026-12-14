import { beforeEach, describe, expect, it, jest } from '@jest/globals'

import { connectMessaging } from './xmtp'

/** The phone's secure store and what the fake SDK was asked. */
const mockPhone = {
  calls: [] as string[],
  failBuild: false,
  failCreate: false,
  secure: new Map<string, string>(),
}

function mockClient(inboxId: string) {
  return {
    conversations: { streamAllMessages: () => ({ end: async () => undefined, onValue: () => new Promise(() => {}) }) },
    inboxId,
  }
}

jest.mock('@xmtp/react-native-sdk', () => ({
  Client: {
    build: async (_identity: unknown, options: { allowOffline?: boolean }, inboxId: string) => {
      mockPhone.calls.push(`build${options.allowOffline ? ' offline' : ''} ${inboxId}`)
      if (mockPhone.failBuild) throw new Error('no database')
      return mockClient(inboxId)
    },
    create: async () => {
      mockPhone.calls.push('create')
      if (mockPhone.failCreate) throw new Error('no network')
      return mockClient('inbox-me')
    },
  },
  generateInboxId: () => 'inbox-from-key',
  LocalSigningKey: { fromHex: () => ({ identity: async () => ({}) }) },
}))
jest.mock('expo-secure-store', () => ({
  deleteItemAsync: async (key: string) => {
    mockPhone.secure.delete(key)
  },
  getItemAsync: async (key: string) => mockPhone.secure.get(key) ?? null,
  setItemAsync: async (key: string, value: string) => {
    mockPhone.secure.set(key, value)
  },
}))
jest.mock('expo-file-system', () => ({ Directory: class {}, Paths: { document: {} } }))

const open = () =>
  connectMessaging({
    getToken: async () => ({ expiresAt: '2030-01-01T00:00:00Z', token: 't' }),
    onError: () => undefined,
    onText: () => undefined,
    serverUrl: 'https://xmtp.test',
  })

describe('opening the chats at start', () => {
  beforeEach(() => {
    mockPhone.calls = []
    mockPhone.failBuild = false
    mockPhone.failCreate = false
    mockPhone.secure = new Map([
      ['messaging.identity-key', 'cd'.repeat(32)],
      ['messaging.database-key', 'ab'.repeat(32)],
    ])
  })

  it('goes to the server the first time, and remembers that the inbox opened', async () => {
    const session = await open()
    expect(mockPhone.calls).toEqual(['create'])
    expect(session.inboxId).toBe('inbox-me')
    await Promise.resolve()
    expect(mockPhone.secure.get('messaging.opened-inbox')).toBe('inbox-me')
  })

  it('opens an inbox it opened before from the phone at once, without the server', async () => {
    mockPhone.secure.set('messaging.opened-inbox', 'inbox-me')
    const session = await open()
    expect(mockPhone.calls).toEqual(['build offline inbox-me'])
    expect(session.inboxId).toBe('inbox-me')
  })

  it('goes the full way when the database does not open that way', async () => {
    mockPhone.secure.set('messaging.opened-inbox', 'inbox-me')
    mockPhone.failBuild = true
    const session = await open()
    expect(mockPhone.calls).toEqual(['build offline inbox-me', 'create'])
    expect(session.inboxId).toBe('inbox-me')
  })

  it('without the server, a first start fails as before: the phone has no chats to open', async () => {
    mockPhone.failBuild = true
    mockPhone.failCreate = true
    await expect(open()).rejects.toThrow('no network')
    expect(mockPhone.calls).toEqual(['create', 'build offline inbox-from-key'])
    expect(mockPhone.secure.has('messaging.opened-inbox')).toBe(false)
  })

  it('opens the chats the phone keeps without the server, but does not count that inbox as opened', async () => {
    mockPhone.failCreate = true
    const session = await open()
    expect(mockPhone.calls).toEqual(['create', 'build offline inbox-from-key'])
    expect(session.inboxId).toBe('inbox-from-key')
    await Promise.resolve()
    // The next start goes the full way again, with the server.
    expect(mockPhone.secure.has('messaging.opened-inbox')).toBe(false)
  })

  it('forgets the opened inbox with the keys at account deletion', async () => {
    mockPhone.secure.set('messaging.opened-inbox', 'inbox-me')
    const { forgetMessagingKeys } = jest.requireActual<typeof import('./xmtp')>('./xmtp')
    await forgetMessagingKeys()
    expect([...mockPhone.secure.keys()]).toEqual([])
  })
})
