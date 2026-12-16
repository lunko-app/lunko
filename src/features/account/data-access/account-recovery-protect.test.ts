import { beforeEach, describe, expect, it, jest } from '@jest/globals'
import { webcrypto } from 'node:crypto'

import { checkTypedKey, keyBehindFingerprint, protectAction } from './account-recovery'
import {
  bioFailure,
  readRecoveryRecord,
  type RecoveryRecord,
  saveKeyUnderFingerprint,
  writeRecoveryRecord,
} from './recovery-store'
import { toHex } from '@/features/account/util/ed25519'
import { encodeRecoveryKey, newRecoveryKey } from '@/features/account/util/recovery-key-code'
import { deriveRecoveryKeys } from '@/features/account/util/recovery-keys'

// The guard in front of the actions that open the whole account (account-recovery.ts): a lockout or another failed
// check never counts as a pass and never loses the key; a key another device replaced since is not used.

const mockSecure = new Map<string, string>()
/** The system prompt: whether a fingerprint is enrolled, the error its next check gives, how often it was shown. */
const mockBio = { available: true, error: null as string | null, shown: 0 }
jest.mock('expo-secure-store', () => {
  const check = (options?: { requireAuthentication?: boolean }) => {
    if (!options?.requireAuthentication) return
    mockBio.shown += 1
    if (mockBio.error) throw new Error(`Could not authenticate the user: ${mockBio.error}`)
  }
  return {
    WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'when-unlocked-this-device-only',
    canUseBiometricAuthentication: () => mockBio.available,
    deleteItemAsync: async (key: string) => void mockSecure.delete(key),
    getItemAsync: async (key: string, options?: { requireAuthentication?: boolean }) => {
      check(options)
      return mockSecure.get(key) ?? null
    },
    setItemAsync: async (key: string, value: string, options?: { requireAuthentication?: boolean }) => {
      check(options)
      mockSecure.set(key, value)
    },
  }
})
const mockLock = { on: false, unlock: true, asked: 0 }
jest.mock('@/features/lock/data-access/lock-store', () => ({ appLock: () => ({ isOn: () => mockLock.on }) }))
jest.mock('@/features/lock/data-access/lock-gate', () => ({
  requireUnlock: async () => {
    mockLock.asked += 1
    return mockLock.unlock
  },
}))
/** The inbox's recovery identity as the network names it; empty: out of reach. */
const mockInbox = { recovery: '' }
jest.mock('@/features/messaging/data-access/shared-messaging', () => ({
  openSharedMessaging: async () => ({
    inboxDevices: async () => ({ installations: [], recoveryAddress: mockInbox.recovery, recoveryIsThisPhone: false }),
  }),
}))
jest.mock('@/core/config', () => ({ EDGE_URL: 'http://edge.invalid', XMTP_URL: 'http://messaging.invalid' }))
jest.mock('react-native-mmkv', () => ({
  createMMKV: () => ({
    clearAll: () => undefined,
    getString: () => undefined,
    remove: () => undefined,
    set: () => undefined,
  }),
}))
jest.mock('@/features/account/data-access/account-store', () => ({ $account: { get: () => ({ status: 'new' }) } }))

if (!globalThis.crypto?.subtle) Object.defineProperty(globalThis, 'crypto', { value: webcrypto })

const LOCKOUT = 'Lockout'
const recordOf = (key: Uint8Array, saved: boolean): RecoveryRecord => {
  const keys = deriveRecoveryKeys(key)
  return { address: keys.identity.address, archive: toHex(keys.archive), edge: keys.edge.publicKeyHex, saved }
}
/** The account's key on this phone, behind the fingerprint. */
async function savedKey(): Promise<Uint8Array> {
  const key = newRecoveryKey()
  await writeRecoveryRecord(recordOf(key, true))
  expect(await saveKeyUnderFingerprint(key, 'LUNKO')).toBe('ok')
  mockInbox.recovery = deriveRecoveryKeys(key).identity.address
  return key
}
const keyIsKept = (key: Uint8Array) => [...mockSecure.values()].includes(toHex(key))

beforeEach(() => {
  mockSecure.clear()
  Object.assign(mockBio, { available: true, error: null, shown: 0 })
  Object.assign(mockLock, { on: false, unlock: true, asked: 0 })
  mockInbox.recovery = ''
})

describe('the fingerprint errors', () => {
  it('tells a cancel, a phone without a fingerprint and a failed check apart, as expo-secure-store words them', () => {
    const of = (text: string) => bioFailure(new Error(`Could not authenticate the user: ${text}`))
    expect(of('User canceled the authentication')).toBe('cancelled')
    expect(of('Timeout')).toBe('cancelled')
    expect(of('No biometrics enrolled')).toBe('none')
    expect(of('No biometrics are currently enrolled')).toBe('none')
    expect(of('Hardware not present')).toBe('none')
    expect(of('No hardware available for biometric authentication.')).toBe('none')
    for (const failed of [
      'Lockout',
      'Lockout permanent',
      'Hardware unavailable',
      'Unable to process',
      'Vendor error',
    ]) {
      expect(of(failed)).toBe('failed')
    }
    expect(bioFailure(new Error('Could not decrypt the value for key'))).toBe('none')
    expect(bioFailure('anything else')).toBe('failed')
  })
})

describe('an action behind the fingerprint', () => {
  it('gives the key behind the fingerprint when it is still the account’s', async () => {
    const key = await savedKey()
    expect(await protectAction('LUNKO')).toEqual({ key, status: 'key' })
  })

  it('stops on a lockout and keeps the key, also with the lock off', async () => {
    const key = await savedKey()
    mockBio.error = LOCKOUT
    expect(await protectAction('LUNKO')).toEqual({ status: 'cancelled' })
    expect(await protectAction('LUNKO')).toEqual({ status: 'cancelled' })
    expect(keyIsKept(key)).toBe(true)
    expect((await readRecoveryRecord())?.saved).toBe(true)
    // The lockout is over: the same key opens.
    mockBio.error = null
    expect(await protectAction('LUNKO')).toEqual({ key, status: 'key' })
  })

  it('stops on a cancel and keeps the key', async () => {
    const key = await savedKey()
    mockBio.error = 'User canceled the authentication'
    expect(await protectAction('LUNKO')).toEqual({ status: 'cancelled' })
    expect(keyIsKept(key)).toBe(true)
  })

  it('asks for the code from now on once no fingerprint is left: the key behind it is gone', async () => {
    const key = await savedKey()
    mockBio.error = 'No biometrics enrolled'
    mockBio.available = false
    expect(await protectAction('LUNKO')).toEqual({ status: 'passed' })
    expect(keyIsKept(key)).toBe(false)
    expect((await readRecoveryRecord())?.saved).toBe(false)
  })

  it('does not use a key another device replaced: the code is asked, and the old key leaves', async () => {
    const old = await savedKey()
    mockInbox.recovery = deriveRecoveryKeys(newRecoveryKey()).identity.address
    expect(await protectAction('LUNKO')).toEqual({ status: 'passed' })
    expect(keyIsKept(old)).toBe(false)
    expect((await readRecoveryRecord())?.saved).toBe(false)
  })

  it('keeps the key when the network is out of reach: offline a key is not stale', async () => {
    const key = await savedKey()
    mockInbox.recovery = ''
    expect(await protectAction('LUNKO')).toEqual({ key, status: 'key' })
  })
})

describe('an action on a phone whose key is not behind the fingerprint', () => {
  it('never passes on a lockout or a cancel of the plain fingerprint check', async () => {
    await writeRecoveryRecord(recordOf(newRecoveryKey(), false))
    mockBio.error = LOCKOUT
    expect(await protectAction('LUNKO')).toEqual({ status: 'cancelled' })
    mockBio.error = 'Lockout permanent'
    expect(await protectAction('LUNKO')).toEqual({ status: 'cancelled' })
    mockBio.error = 'User canceled the authentication'
    expect(await protectAction('LUNKO')).toEqual({ status: 'cancelled' })
    mockBio.error = null
    expect(await protectAction('LUNKO')).toEqual({ status: 'passed' })
  })

  it('passes as a phone without a fingerprint when none is left after all', async () => {
    await writeRecoveryRecord(recordOf(newRecoveryKey(), false))
    mockBio.error = 'No biometrics enrolled'
    expect(await protectAction('LUNKO')).toEqual({ status: 'passed' })
  })

  it('asks for the LUNKO PIN when the lock is on, and stops without it', async () => {
    await writeRecoveryRecord(recordOf(newRecoveryKey(), false))
    mockLock.on = true
    mockLock.unlock = false
    expect(await protectAction('LUNKO')).toEqual({ status: 'cancelled' })
    mockLock.unlock = true
    expect(await protectAction('LUNKO')).toEqual({ status: 'passed' })
    expect(mockLock.asked).toBe(2)
    expect(mockBio.shown).toBe(0)
  })
})

describe('the code behind the fingerprint, shown', () => {
  it('stays behind a lockout and is not shown once another device replaced it', async () => {
    const key = await savedKey()
    mockBio.error = LOCKOUT
    expect(await keyBehindFingerprint('LUNKO')).toBe('cancelled')
    expect(keyIsKept(key)).toBe(true)
    mockBio.error = null
    expect(await keyBehindFingerprint('LUNKO')).toEqual(key)
    mockInbox.recovery = deriveRecoveryKeys(newRecoveryKey()).identity.address
    expect(await keyBehindFingerprint('LUNKO')).toBe('gone')
    expect(keyIsKept(key)).toBe(false)
  })
})

describe('a typed code after another device replaced the key', () => {
  it('matches the inbox’s new key, not the record left on this phone, and keeps the new key’s record', async () => {
    const old = await savedKey()
    const replaced = newRecoveryKey()
    mockInbox.recovery = deriveRecoveryKeys(replaced).identity.address
    expect(await checkTypedKey(encodeRecoveryKey(old))).toBe('other')
    expect(await checkTypedKey(encodeRecoveryKey(replaced))).toBe('match')
    expect(await readRecoveryRecord()).toEqual(recordOf(replaced, false))
    expect(keyIsKept(old)).toBe(false)
    // Offline the record on this phone decides.
    mockInbox.recovery = ''
    expect(await checkTypedKey(encodeRecoveryKey(replaced))).toBe('match')
  })
})
