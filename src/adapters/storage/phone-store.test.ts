import { beforeEach, describe, expect, it, jest } from '@jest/globals'

import { ENCRYPTED_STORES, openPhoneStore, rekeyPhoneStores, setStoreEncryptionForTest } from './phone-store'

// A model of the store library: one native instance per id (as MMKV keeps them), with the key it is encrypted
// under. Opening an encrypted file with no key or another key reads nothing back, as the library does.
interface FakeFile {
  key: string | null
  values: Map<string, string>
}
const mockFiles = new Map<string, FakeFile>()
const mockSecure = new Map<string, string>()
const mockSecureFails = { read: false }
/** Stores whose encryption throws, as when the process dies in the middle of the update. */
const mockEncryptFails = new Set<string>()

jest.mock('react-native', () => ({ Platform: { OS: 'android' } }))
jest.mock('expo-secure-store', () => ({
  getItem: (slot: string) => {
    if (mockSecureFails.read) throw new Error('keystore unavailable')
    return mockSecure.get(slot) ?? null
  },
  setItem: (slot: string, value: string) => void mockSecure.set(slot, value),
}))
jest.mock('react-native-mmkv', () => ({
  createMMKV: ({ encryptionKey, id }: { encryptionKey?: string; id: string }) => {
    const file = mockFiles.get(id) ?? { key: encryptionKey ?? null, values: new Map<string, string>() }
    if (!mockFiles.has(id)) mockFiles.set(id, file)
    const readable = () => file.key === (encryptionKey ?? file.key)
    return {
      clearAll: () => file.values.clear(),
      encrypt: (key: string) => {
        if (mockEncryptFails.has(id)) throw new Error('cut short')
        file.key = key
        encryptionKey = key
      },
      getString: (key: string) => (readable() ? file.values.get(key) : undefined),
      remove: (key: string) => file.values.delete(key),
      set: (key: string, value: string) => void file.values.set(key, value),
      trim: () => undefined,
    }
  },
}))

const STATE_SLOT = 'store.keys.v1'

describe('the encrypted stores on the phone', () => {
  beforeEach(() => {
    mockFiles.clear()
    mockSecure.clear()
    mockSecureFails.read = false
    mockEncryptFails.clear()
    setStoreEncryptionForTest(true)
  })

  it('encrypts the stores an older version kept plain, and keeps what they held', () => {
    mockFiles.set('lunko-look', { key: null, values: new Map([['theme', 'mint']]) })
    const look = openPhoneStore('lunko-look')
    expect(look.getString('theme')).toBe('mint')
    const state = JSON.parse(mockSecure.get(STATE_SLOT) ?? '{}') as { key: string; encrypted: string[] }
    expect(state.key).toHaveLength(32)
    expect([...state.encrypted].sort()).toEqual([...ENCRYPTED_STORES].sort())
    for (const id of ENCRYPTED_STORES) expect(mockFiles.get(id)?.key).toBe(state.key)
  })

  it('saves the key first, so an update cut short resumes with the same key on the next start', () => {
    jest.spyOn(console, 'warn').mockImplementation(() => undefined)
    mockFiles.set('app', { key: null, values: new Map([['account', 'ana']]) })
    mockFiles.set('lunko-currency', { key: null, values: new Map([['code', 'EUR']]) })
    mockFiles.set('lunko-look', { key: null, values: new Map([['theme', 'mint']]) })
    // The second store fails: `app` is already encrypted by then.
    expect(ENCRYPTED_STORES[1]).toBe('lunko-currency')
    mockEncryptFails.add('lunko-currency')
    openPhoneStore('app')
    const cut = JSON.parse(mockSecure.get(STATE_SLOT) ?? '{}') as { key: string; encrypted: string[] }
    expect(cut.key).toHaveLength(32)
    expect(cut.encrypted).toEqual(['app'])
    expect(mockFiles.get('app')?.key).toBe(cut.key)
    // In the same run a store still plain is not opened with the key: it stays as it is on disk.
    openPhoneStore('lunko-look')
    expect(mockFiles.get('lunko-look')).toEqual({ key: null, values: new Map([['theme', 'mint']]) })

    // The next start: a fresh load of the module, the failure gone.
    mockEncryptFails.clear()
    jest.isolateModules(() => {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const fresh = require('./phone-store') as typeof import('./phone-store')
      fresh.setStoreEncryptionForTest(true)
      expect(fresh.openPhoneStore('app').getString('account')).toBe('ana')
      expect(fresh.openPhoneStore('lunko-currency').getString('code')).toBe('EUR')
      expect(fresh.openPhoneStore('lunko-look').getString('theme')).toBe('mint')
    })
    const done = JSON.parse(mockSecure.get(STATE_SLOT) ?? '{}') as { key: string; encrypted: string[] }
    expect(done.key).toBe(cut.key)
    expect([...done.encrypted].sort()).toEqual([...ENCRYPTED_STORES].sort())
    for (const id of ENCRYPTED_STORES) expect(mockFiles.get(id)?.key).toBe(cut.key)
  })

  it('opens with the saved key on the next start and does not encrypt again', () => {
    openPhoneStore('lunko-pay').set('queued', '1')
    const first = mockSecure.get(STATE_SLOT)
    setStoreEncryptionForTest(true)
    expect(openPhoneStore('lunko-pay').getString('queued')).toBe('1')
    expect(mockSecure.get(STATE_SLOT)).toBe(first)
  })

  it('gives every caller of one id the same store', () => {
    expect(openPhoneStore('lunko-dev')).toBe(openPhoneStore('lunko-dev'))
  })

  it('after a wipe empties every store and encrypts it under a new key', () => {
    openPhoneStore('lunko-wallet-link').set('pair', 'x')
    const before = JSON.parse(mockSecure.get(STATE_SLOT) ?? '{}') as { key: string }
    // The wipe removed the whole secure store first.
    mockSecure.clear()
    rekeyPhoneStores()
    const after = JSON.parse(mockSecure.get(STATE_SLOT) ?? '{}') as { key: string }
    expect(after.key).toHaveLength(32)
    expect(after.key).not.toBe(before.key)
    expect(openPhoneStore('lunko-wallet-link').getString('pair')).toBeUndefined()
    for (const id of ENCRYPTED_STORES) expect(mockFiles.get(id)?.key).toBe(after.key)
  })

  it("a wipe empties the chats' memory too: the devices each chat holds and a held text", () => {
    openPhoneStore('lunko-chats').set('held.me', '[]')
    mockSecure.clear()
    rekeyPhoneStores()
    expect(openPhoneStore('lunko-chats').getString('held.me')).toBeUndefined()
  })

  it('keeps a store in memory for the run when the key cannot be read, and leaves the file alone', () => {
    jest.spyOn(console, 'warn').mockImplementation(() => undefined)
    mockFiles.set('lunko-look', { key: 'k'.repeat(32), values: new Map([['theme', 'mint']]) })
    mockSecureFails.read = true
    const look = openPhoneStore('lunko-look')
    look.set('theme', 'blue')
    expect(look.getString('theme')).toBe('blue')
    expect(mockFiles.get('lunko-look')?.values.get('theme')).toBe('mint')
  })

  it('makes keys from the system random source, all different', () => {
    const keys = new Set<string>()
    for (let i = 0; i < 20; i += 1) {
      mockSecure.clear()
      setStoreEncryptionForTest(true)
      openPhoneStore('app')
      keys.add((JSON.parse(mockSecure.get(STATE_SLOT) ?? '{}') as { key: string }).key)
    }
    expect(keys.size).toBe(20)
    for (const key of keys) expect(key).toMatch(/^[A-Za-z0-9_-]{32}$/)
  })
})
