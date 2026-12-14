import { beforeEach, describe, expect, it, jest } from '@jest/globals'
import { webcrypto } from 'node:crypto'

import { decodeRecoveryCode } from '@/features/account/util/recovery-code'

import { readRecoveryCode } from './recovery-key'
import {
  adoptDeviceKey,
  deviceKeyFromSeed,
  forgetDeviceKey,
  loadDeviceKey,
  peekDeviceKey,
  rememberDeviceKeyName,
} from './device-key'

// The device key in the phone's secure store, with WebCrypto as Node has it: the recovery key shown
// on screen is this key, a key typed back from it signs as the same key, and the phone remembers
// which key has a name so that a restore never writes over it.

const mockSecure = new Map<string, string>()
jest.mock('expo-secure-store', () => ({
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'when-unlocked-this-device-only',
  deleteItemAsync: async (key: string) => void mockSecure.delete(key),
  getItemAsync: async (key: string) => mockSecure.get(key) ?? null,
  setItemAsync: async (key: string, value: string) => void mockSecure.set(key, value),
}))
// Recovery reads Edge only in restoreAccount, which this file does not call.
jest.mock('@/features/account/data-access/edge-account', () => ({}))

if (!globalThis.crypto?.subtle) Object.defineProperty(globalThis, 'crypto', { value: webcrypto })

beforeEach(async () => {
  await forgetDeviceKey()
  mockSecure.clear()
})

describe('the device key and its recovery key', () => {
  it('shows nothing before the phone has a key, and never makes one to show', async () => {
    expect(await readRecoveryCode()).toBeNull()
    expect(await peekDeviceKey()).toBeNull()
    expect(mockSecure.size).toBe(0)
  })

  it('is the same key when typed back: same public key, same signature', async () => {
    const key = await loadDeviceKey()
    const code = await readRecoveryCode()
    const decoded = await decodeRecoveryCode(code ?? '')
    if (!decoded.ok) throw new Error('the shown key did not read back')
    const typedBack = await deviceKeyFromSeed(decoded.seed)

    expect(typedBack.publicKeyHex).toBe(key.publicKeyHex)
    expect(await typedBack.sign('LUNKO name claim v1\nhandle: anna_k\nnonce: n1')).toBe(
      await key.sign('LUNKO name claim v1\nhandle: anna_k\nnonce: n1'),
    )
  })

  it('remembers the name Edge gave this key, and only for this key', async () => {
    const key = await loadDeviceKey()
    await rememberDeviceKeyName('ab'.repeat(32), 'someone_else')
    expect((await peekDeviceKey())?.handle).toBeNull()
    await rememberDeviceKeyName(key.publicKeyHex, 'anna_k')
    expect((await peekDeviceKey())?.handle).toBe('anna_k')
  })

  it('takes a restored key as this phone’s key, with its name', async () => {
    const before = await loadDeviceKey()
    const seed = webcrypto.getRandomValues(new Uint8Array(32))
    await adoptDeviceKey(seed, 'olena')

    const after = await loadDeviceKey()
    const own = await peekDeviceKey()
    expect(after.publicKeyHex).not.toBe(before.publicKeyHex)
    expect(after.publicKeyHex).toBe((await deviceKeyFromSeed(seed)).publicKeyHex)
    expect(own?.handle).toBe('olena')
    expect(own?.seed).toEqual(seed)
  })

  it('leaves the phone on account deletion', async () => {
    await loadDeviceKey()
    await forgetDeviceKey()
    expect(await peekDeviceKey()).toBeNull()
  })
})
