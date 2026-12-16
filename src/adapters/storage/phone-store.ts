// The app's key-value stores on the phone, encrypted: MMKV with AES-256 under one 32-character key that lives in
// the secure store (Android Keystore). The stores are opened while modules load, so the key is read synchronously
// (`SecureStore.getItem`), once per run. The web build has its own store (storage/web/mmkv.ts), which encrypts
// every record itself, so there this opens a store as it is.
//
// Stores kept in 1.1.1 and before were plain. The first start after the update makes the key and saves it in one
// secure-store entry first, then encrypts each store in place and adds it to the entry's list right after. A start
// cut short in between resumes with the same key, so a store already encrypted always stays readable. Only `lunko-lock`
// (tries and timings, no personal data) and `lunko-wipe` (the mark of an unfinished wipe) stay plain, and they
// are opened elsewhere.
//
// A wipe of the phone removes the key with the rest of the secure store; `rekeyPhoneStores` then gives every store,
// emptied, a fresh key, so what the next person keeps is encrypted again.

import { Platform } from 'react-native'
import { createMMKV, type MMKV } from 'react-native-mmkv'

/** Every store this module opens. A test reads every store id of the app against this list. */
export const ENCRYPTED_STORES = [
  'app',
  'lunko-currency',
  'lunko-dev',
  'lunko-features',
  'lunko-layout',
  'lunko-look',
  'lunko-money',
  'lunko-pay',
  'lunko-saved',
  'lunko-spaces',
  'lunko-wallet-link',
  'lunko-chats',
] as const
export type EncryptedStoreId = (typeof ENCRYPTED_STORES)[number]

const STATE_SLOT = 'store.keys.v1'
const KEY_LENGTH = 32
const KEY_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_'
const ENCRYPTION = 'AES-256' as const

interface StoreState {
  key: string
  encrypted: string[]
}

let state: StoreState | null = null

/** Test runs have no secure store and mock the store library: there stores open as they are, unless a test asks. */
function underTest(): boolean {
  return globalThis.process != null && process.env.JEST_WORKER_ID != null
}

let encrypting = Platform.OS !== 'web' && !underTest()

/** Tests only: turns the encryption on (or off) and forgets what was opened. */
export function setStoreEncryptionForTest(on: boolean): void {
  encrypting = on
  state = null
  opened.clear()
  native.clear()
}

/** 32 characters from a 64-character alphabet, 6 random bits each (the store library takes the key as text). */
function newKey(): string {
  const bytes = globalThis.crypto.getRandomValues(new Uint8Array(KEY_LENGTH))
  let key = ''
  for (const byte of bytes) key += KEY_ALPHABET[byte & 63]
  return key
}

type SecureStoreModule = typeof import('expo-secure-store')

/** Read only when a store is encrypted: the web build and tests that render screens have no secure store. */
function secureStore(): SecureStoreModule {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  return require('expo-secure-store') as SecureStoreModule
}

function readState(): StoreState | null {
  const raw = secureStore().getItem(STATE_SLOT)
  if (!raw) return null
  try {
    const parsed = JSON.parse(raw) as Partial<StoreState>
    if (typeof parsed.key !== 'string' || parsed.key.length !== KEY_LENGTH || !Array.isArray(parsed.encrypted)) {
      return null
    }
    return { encrypted: parsed.encrypted.filter((id) => typeof id === 'string'), key: parsed.key }
  } catch {
    return null
  }
}

function saveState(next: StoreState): void {
  secureStore().setItem(STATE_SLOT, JSON.stringify(next))
}

function writeState(next: StoreState): void {
  saveState(next)
  state = next
}

/**
 * The key, and every store encrypted with it. On the first start after the update (no entry yet) the key is saved
 * before any store changes, and each store kept plain until now is added to the entry as soon as it is encrypted:
 * a start cut short in between finds the same key and goes on from the store it stopped at. Until every store is
 * done the state is not kept for the run, so a store still plain is never opened with the key.
 */
function storeState(): StoreState {
  if (state) return state
  const saved = readState()
  if (saved && ENCRYPTED_STORES.every((id) => saved.encrypted.includes(id))) {
    state = saved
    return saved
  }
  const key = saved?.key ?? newKey()
  const done = new Set(saved?.encrypted ?? [])
  if (!saved) saveState({ encrypted: [...done], key })
  for (const id of ENCRYPTED_STORES) {
    if (done.has(id)) continue
    // The file as it is on disk: plain (kept by an older version) or not there yet.
    createMMKV({ id }).encrypt(key, ENCRYPTION)
    done.add(id)
    saveState({ encrypted: [...done], key })
  }
  const complete = { encrypted: [...done], key }
  state = complete
  return complete
}

/** The part of a store the app uses. */
export type PhoneStore = Pick<
  MMKV,
  'clearAll' | 'contains' | 'getAllKeys' | 'getBoolean' | 'getNumber' | 'getString' | 'remove' | 'set'
>

/**
 * A store kept in memory for this run only: the secure store could not give the key. The file on disk is left as
 * it is (opening it without its key would lose it), and the app still starts.
 */
function memoryStore(): PhoneStore {
  const values = new Map<string, boolean | number | string | ArrayBuffer>()
  return {
    clearAll: () => values.clear(),
    contains: (key) => values.has(key),
    getAllKeys: () => [...values.keys()],
    getBoolean: (key) => {
      const value = values.get(key)
      return typeof value === 'boolean' ? value : undefined
    },
    getNumber: (key) => {
      const value = values.get(key)
      return typeof value === 'number' ? value : undefined
    },
    getString: (key) => {
      const value = values.get(key)
      return typeof value === 'string' ? value : undefined
    },
    remove: (key) => values.delete(key),
    set: (key, value) => void values.set(key, value),
  }
}

const opened = new Map<string, PhoneStore>()
/** The native stores among them, the ones a wipe gives a new key. */
const native = new Map<string, MMKV>()

/** Opens one of the app's stores, encrypted. Every caller of the same id shares one instance. */
export function openPhoneStore(id: EncryptedStoreId): PhoneStore {
  const existing = opened.get(id)
  if (existing) return existing
  let store: PhoneStore
  if (!encrypting) {
    const plain = createMMKV({ id })
    native.set(id, plain)
    store = plain
  } else {
    try {
      const encrypted = createMMKV({ encryptionKey: storeState().key, encryptionType: ENCRYPTION, id })
      native.set(id, encrypted)
      store = encrypted
    } catch (error) {
      console.warn('[store] the key is unavailable; this store lives in memory for this run:', id, String(error))
      store = memoryStore()
    }
  }
  opened.set(id, store)
  return store
}

/**
 * After a wipe: every store is emptied and encrypted again under a fresh key (the old key went with the secure
 * store). A store that was not open is opened as it is; what it held is unreadable without the old key and is
 * cleared all the same.
 */
export function rekeyPhoneStores(): void {
  if (!encrypting) {
    for (const id of ENCRYPTED_STORES) openPhoneStore(id).clearAll()
    return
  }
  const key = newKey()
  for (const id of ENCRYPTED_STORES) {
    // A store kept in memory this run is emptied too; its file is opened as it is and emptied under the new key.
    opened.get(id)?.clearAll()
    const store = native.get(id) ?? createMMKV({ id })
    store.clearAll()
    store.encrypt(key, ENCRYPTION)
    store.trim()
    native.set(id, store)
  }
  writeState({ encrypted: [...ENCRYPTED_STORES], key })
}
