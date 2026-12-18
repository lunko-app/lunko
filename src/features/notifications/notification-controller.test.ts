import { beforeEach, describe, expect, it, jest } from '@jest/globals'
import { randomFillSync } from 'node:crypto'

import { chooseNotifications, $notifications, syncNotifications, suspendNotifications } from './notification-controller'

const mockDb = new Map<string, string>()
const mockCalls: string[] = []
let mockEpoch: string | null = null
let mockAllowed = true
let mockWiping = false
let mockAccount = true
let mockAvailable = true
let mockFailHook = false
let mockRevoked = false
let mockForeground = false
let mockBlock: Promise<void> | null = null
const mockClient = { project: 'project', sender: 'sender', appId: 'app', key: 'test' }
const mockMessage = 'text kept on the phone'
const mockNow = Date.now() + 60_000
const mockSent: string[] = []
const mockChannels: string[] = []

jest.mock('react-native', () => ({
  AppState: {
    get currentState() {
      return mockForeground ? 'active' : 'background'
    },
  },
}))
jest.mock('@/core/config', () => ({ EDGE_URL: 'https://edge.example.org' }))
jest.mock('@/adapters/storage/phone-store', () => ({
  openPhoneStore: () => ({
    getString: (name: string) => mockDb.get(name),
    set: (name: string, v: string) => mockDb.set(name, v),
    remove: (name: string) => mockDb.delete(name),
  }),
}))
jest.mock('@/features/account/data-access/account-store', () => ({
  $account: { get: () => (mockAccount ? { status: 'ready', profile: { language: 'uk' } } : { status: 'new' }) },
  loadAccount: async () => undefined,
}))
jest.mock('@/features/account/data-access/wipe-guard', () => ({ isWiping: () => mockWiping, readWipeMark: () => null }))
jest.mock('@/features/account/data-access/device-key', () => ({
  peekDeviceKey: async () => ({ seed: new Uint8Array(32), publicKeyHex: 'ab'.repeat(32) }),
  deviceKeyFromSeed: async () => ({}),
}))
let mockRevokedHere = false
jest.mock('@/features/account/data-access/revoked-here', () => ({
  isRevokedHere: async () => mockRevokedHere,
  isRevokedKey: () => mockRevoked,
  noteRevokedHere: async () => {
    mockRevokedHere = true
  },
  onRevokedHere: jest.fn(),
}))
jest.mock('@/features/account/data-access/edge-account', () => {
  class EdgeError extends Error {
    status = 401
  }
  return { EdgeError, refused: () => new EdgeError() }
})
jest.mock('@/features/account/data-access/edge-devices', () => ({
  signedCall: async (
    path: string,
    _: unknown,
    message: (nonce: string) => string,
    fields?: () => Record<string, string>,
  ) => {
    if (path !== '/devices/notifications') throw new Error('unexpected endpoint')
    const text = message('nonce')
    const action = ['config', 'enable', 'disable'].find((a) => text.includes('action: ' + a))
    // The body names the action the phone signed, as Edge reads it.
    if (fields?.().action !== action) throw new Error('the body does not name the signed action')
    mockCalls.push('edge ' + action)
    if (mockRevoked) return { status: 401, body: {} }
    if (action === 'enable' && (!fields?.().token || text.includes(fields().token!))) throw new Error('bad proof')
    return { status: 200, body: { client: mockClient, ok: true } }
  },
}))
jest.mock('@/features/messaging/data-access/shared-messaging', () => ({
  openSharedMessaging: async () => ({
    enableWake: async (url: string, key: Uint8Array) => {
      if (!/^https:\/\/edge\.example\.org\/notifications\/wake\/[a-f0-9]{64}$/.test(url) || key.length !== 32)
        throw new Error('unexpected channel')
      mockCalls.push('subscribe')
      if (mockFailHook) throw new Error('subscription failed')
    },
    disableWake: async () => {
      mockCalls.push('unsubscribe')
    },
    chats: async () => {
      mockCalls.push('sync')
      if (mockBlock) await mockBlock
      return [{ consent: 'allowed', peerInboxId: 'a', last: { text: mockMessage, sentAt: new Date(mockNow) } }]
    },
  }),
}))
jest.mock('@/features/my-lunko/data-access/features-store', () => ({
  $features: { get: () => ({ money: true, lens: true }) },
}))
jest.mock('@/i18n/language', () => ({ copyIn: (copy: { uk: unknown }) => copy.uk, toUiLanguage: () => 'uk' }))
jest.mock('@/adapters/notifications/native', () => ({
  askForNotifications: async () => {
    mockCalls.push('ask')
    return mockAllowed
  },
  nativeWake: () => ({
    available: () => mockAvailable,
    permitted: () => mockAllowed,
    activate: (value: string) => {
      mockEpoch = value
      mockCalls.push('activate')
    },
    register: async () => {
      mockCalls.push('register')
      return 'test-installation'
    },
    unregister: async () => {
      mockCalls.push('unregister')
    },
    stop: () => {
      mockEpoch = null
      mockCalls.push('stop')
    },
    show: (epoch: string, title: string, channel: string) => {
      if (epoch !== mockEpoch) throw new Error('stale job')
      mockSent.push(title)
      mockChannels.push(channel)
      return true
    },
  }),
}))

beforeEach(() => {
  mockRevokedHere = false
  mockDb.clear()
  mockEpoch = null
  mockCalls.length = 0
  mockSent.length = 0
  mockChannels.length = 0
  mockAllowed = true
  mockWiping = false
  mockAccount = true
  mockAvailable = true
  mockRevoked = false
  mockFailHook = false
  mockForeground = false
  mockBlock = null
  if (!globalThis.crypto?.getRandomValues)
    Object.defineProperty(globalThis, 'crypto', { configurable: true, value: { getRandomValues: randomFillSync } })
  $notifications.set({ on: false, busy: false, problem: null })
})

describe('opt-in notifications', () => {
  it('does not register, open messaging or contact Edge on a fresh start or a stray job', async () => {
    await syncNotifications()
    await syncNotifications({ epoch: 'old', refresh: true })
    expect(mockCalls).toEqual([])
  })
  it('does not ask for permission when unavailable or contact Google when denied', async () => {
    mockAvailable = false
    await chooseNotifications(true)
    expect(mockCalls).toEqual([])
    mockAvailable = true
    mockAllowed = false
    await chooseNotifications(true)
    expect(mockCalls).toEqual(['ask'])
    expect($notifications.get().problem).toBe('permission')
  })
  it('only enables a fully registered route, syncs before display, collapses duplicates and shows no content', async () => {
    await chooseNotifications(true)
    expect(mockCalls).toEqual(['ask', 'edge config', 'register', 'edge enable', 'subscribe', 'activate'])
    const job = { epoch: mockEpoch!, refresh: false }
    await Promise.all([syncNotifications(job), syncNotifications(job)])
    expect(mockSent).toEqual(['Нове повідомлення'])
    // The phone's settings name the channel, not the first alert.
    expect(mockChannels).toEqual(['Сповіщення про повідомлення'])
    expect([...mockDb.values()].join('')).not.toContain(mockMessage)
    await chooseNotifications(false)
    expect(mockCalls).toEqual(expect.arrayContaining(['stop', 'unsubscribe', 'unregister', 'edge disable']))
    expect(mockDb.size).toBe(0)
    await syncNotifications(job)
    expect(mockSent.length).toBe(1)
  })
  it('rolls back the phone and relay if the message server rejects the registration', async () => {
    mockFailHook = true
    await chooseNotifications(true)
    expect(mockEpoch).toBeNull()
    expect(mockCalls).toEqual(expect.arrayContaining(['unregister', 'edge disable', 'unsubscribe']))
    expect($notifications.get().on).toBe(false)
  })
  it('wakes neither an account that has gone nor the foreground nor a revoked device', async () => {
    await chooseNotifications(true)
    const job = { epoch: mockEpoch!, refresh: false }
    mockForeground = true
    await syncNotifications(job)
    mockForeground = false
    mockAccount = false
    await syncNotifications(job)
    mockAccount = true
    mockRevoked = true
    await syncNotifications(job)
    expect(mockSent).toEqual([])
    expect(mockCalls).not.toContain('sync')
    expect(mockEpoch).toBeNull()
    // The refusal is written down for the rest of the app.
    expect(mockRevokedHere).toBe(true)
  })
  it('forgets its alerts the moment the phone turns out to be revoked elsewhere in the app', async () => {
    await chooseNotifications(true)
    expect(mockDb.size).toBe(1)
    const { onRevokedHere } = jest.requireMock<{ onRevokedHere: jest.Mock<(listener: () => void) => void> }>(
      '@/features/account/data-access/revoked-here',
    )
    for (const [listener] of onRevokedHere.mock.calls) listener()
    expect(mockDb.size).toBe(0)
    expect(mockEpoch).toBeNull()
    expect($notifications.get().on).toBe(false)
  })
  it('a phone already known to be revoked asks the relay nothing and forgets its alerts', async () => {
    await chooseNotifications(true)
    const job = { epoch: mockEpoch!, refresh: false }
    mockCalls.length = 0
    mockRevokedHere = true
    await syncNotifications(job)
    expect(mockCalls.filter((call) => call.startsWith('edge') || call === 'sync')).toEqual([])
    expect(mockEpoch).toBeNull()
    expect(mockDb.size).toBe(0)
  })
  it('a wipe during the sync prevents a late notification', async () => {
    await chooseNotifications(true)
    let release!: () => void
    mockBlock = new Promise<void>((r) => {
      release = r
    })
    const job = syncNotifications({ epoch: mockEpoch!, refresh: false })
    for (let i = 0; i < 50 && !mockCalls.includes('sync'); i++) await Promise.resolve()
    expect(mockCalls).toContain('sync')
    mockWiping = true
    suspendNotifications()
    release()
    await job
    expect(mockSent).toEqual([])
    expect(mockEpoch).toBeNull()
  })
})
