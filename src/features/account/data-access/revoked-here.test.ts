import { beforeEach, describe, expect, it, jest } from '@jest/globals'

import { EdgeError } from './edge-account'
import {
  $revokedHere,
  checkStillOurs,
  isRevokedHere,
  isRevokedKey,
  noteRevokedHere,
  onRevokedHere,
} from './revoked-here'

const mockStore = new Map<string, string>()
let mockKey: string | null = 'aa'
let mockMove: unknown = null
let mockRecovery = true
let mockAnswer: unknown = null
let mockAsked = 0

jest.mock('@/adapters/storage/phone-store', () => ({
  openPhoneStore: () => ({
    getString: (key: string) => mockStore.get(key),
    set: (key: string, value: string) => mockStore.set(key, value),
  }),
}))
jest.mock('@/features/account/data-access/device-key', () => ({
  peekDeviceKey: async () => (mockKey ? { publicKeyHex: mockKey } : null),
}))
jest.mock('@/features/account/data-access/edge-account', () => ({
  EdgeError: class EdgeError extends Error {
    status: number
    code: string
    constructor(...args: [number, string]) {
      super(args[1])
      this.status = args[0]
      this.code = args[1]
    }
  },
}))
jest.mock('@/features/account/data-access/edge-devices', () => ({
  listDevicesOnEdge: async () => {
    mockAsked += 1
    if (mockAnswer) throw mockAnswer
    return []
  },
}))
jest.mock('@/features/account/data-access/recovery-store', () => ({
  hasRecoveryKey: async () => mockRecovery,
  readMove: async () => mockMove,
}))
jest.mock('@/features/account/util/device-subject', () => ({ deviceSubject: (key: string) => `subject of ${key}` }))

// Each test is ten minutes after the one before it, so the once-a-minute limit starts afresh.
let now = 0
beforeEach(() => {
  mockStore.clear()
  mockKey = 'aa'
  mockMove = null
  mockRecovery = true
  mockAnswer = null
  mockAsked = 0
  $revokedHere.set(false)
  now += 600_000
})

const revoked = () => new EdgeError(401, 'device_revoked')

describe('a phone revoked with the recovery key', () => {
  it('knows the refusal of a revoked key from any other', () => {
    expect(isRevokedKey(revoked())).toBe(true)
    expect(isRevokedKey(new EdgeError(401, 'bad_signature'))).toBe(false)
    expect(isRevokedKey(new EdgeError(403, 'device_revoked'))).toBe(false)
    expect(isRevokedKey(new Error('device_revoked'))).toBe(false)
  })

  it('remembers it over a restart and tells those who work with the network, once', async () => {
    let told = 0
    const stop = onRevokedHere(() => (told += 1))
    await noteRevokedHere()
    await noteRevokedHere()
    stop()
    expect(told).toBe(1)
    $revokedHere.set(false)
    expect(await isRevokedHere()).toBe(true)
    expect($revokedHere.get()).toBe(true)
  })

  it('is the account’s again with a new key', async () => {
    await noteRevokedHere()
    mockKey = 'bb'
    expect(await isRevokedHere()).toBe(false)
    expect($revokedHere.get()).toBe(false)
  })

  it('is not revoked while the phone itself moves to a recovery key, nor with no key at all', async () => {
    mockMove = { messagingDone: true, next: 'cc' }
    await noteRevokedHere()
    expect($revokedHere.get()).toBe(false)
    mockMove = null
    mockKey = null
    await noteRevokedHere()
    expect($revokedHere.get()).toBe(false)
  })

  it('asks Edge on coming back, at most once a minute, and notes the refusal', async () => {
    await checkStillOurs(now)
    await checkStillOurs(now + 30_000)
    expect(mockAsked).toBe(1)
    expect($revokedHere.get()).toBe(false)
    mockAnswer = revoked()
    await checkStillOurs(now + 61_000)
    expect($revokedHere.get()).toBe(true)
    await checkStillOurs(now + 200_000)
    expect(mockAsked).toBe(2)
  })

  it('takes no other failure for a revoke, and asks again at the next chance', async () => {
    mockAnswer = new Error('offline')
    await checkStillOurs(now)
    expect($revokedHere.get()).toBe(false)
    await checkStillOurs(now + 1_000)
    expect(mockAsked).toBe(2)
  })

  it('asks nothing for an account with no recovery key: nobody can revoke its only phone', async () => {
    mockRecovery = false
    await checkStillOurs(now)
    expect(mockAsked).toBe(0)
  })
})
