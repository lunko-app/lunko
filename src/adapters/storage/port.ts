// Local storage ports for surfaces that have no phone keystore: the computer now, the browser
// extension later. The phone keeps using expo-secure-store and MMKV directly; a web build reaches
// them only through these ports (metro.config.js swaps the two packages for the facades in ./web).
//
// - SecureKV holds small secrets (keys, seeds) under the operating system's own protection: on
//   Windows the desktop shell seals every value with DPAPI for the signed-in Windows account.
// - EncryptedKV is the synchronous key-value store the screens expect from MMKV. Every value is
//   encrypted with AES-256-GCM before it reaches the disk; the key comes from SecureKV.
//
// Neither port ever holds a money key or a seed phrase: the computer has none, the phone signs.

/** Small secrets kept by the operating system. Keys are `[A-Za-z0-9._-]`, as in expo-secure-store. */
export interface SecureKV {
  /** The stored value, or null when nothing is stored under `key`. Throws when the store cannot be read. */
  getItem(key: string): Promise<string | null>
  /** Stores `value` under `key`, replacing an older value. */
  setItem(key: string, value: string): Promise<void>
  /** Removes `key`; nothing happens when it is absent. */
  deleteItem(key: string): Promise<void>
  /** Removes every value, sealed or not: starting over on this computer. */
  clear(): Promise<void>
}

/** One value of an EncryptedKV store, with the type it was written with (as MMKV keeps it). */
export type KVValue = { t: 's'; v: string } | { t: 'n'; v: number } | { t: 'b'; v: boolean }

/** A named store, synchronous like MMKV: reads come from memory, writes reach the disk encrypted. */
export interface EncryptedKV {
  readonly id: string
  getString(key: string): string | undefined
  getNumber(key: string): number | undefined
  getBoolean(key: string): boolean | undefined
  set(key: string, value: string | number | boolean): void
  contains(key: string): boolean
  getAllKeys(): string[]
  /** Removes `key`; true when it was there. */
  remove(key: string): boolean
  clearAll(): void
  /** Called with the key after every change of this store. */
  addOnValueChangedListener(listener: (key: string) => void): { remove: () => void }
}

/** One encrypted record on disk. `id` is a keyed hash of the store and the key, never the key itself. */
export interface KVRecord {
  id: string
  iv: Uint8Array
  data: Uint8Array
}

/** Where EncryptedKV keeps its records: IndexedDB on the web, memory in tests. */
export interface KVRecordStore {
  readAll(): Promise<KVRecord[]>
  put(record: KVRecord): Promise<void>
  delete(id: string): Promise<void>
  /** Removes every record: starting over on this computer. */
  clear(): Promise<void>
}

/** SecureKV keys follow expo-secure-store: letters, digits, `.`, `-` and `_`, at most 128 characters. */
export const SECURE_KEY_PATTERN = /^[A-Za-z0-9._-]{1,128}$/

/** The largest SecureKV value: secrets are small, and the desktop shell refuses more. */
export const SECURE_VALUE_MAX_BYTES = 64 * 1024

export function assertSecureKey(key: string): void {
  if (!SECURE_KEY_PATTERN.test(key)) {
    throw new Error('SecureKV keys contain only letters, digits, ".", "-" and "_", at most 128 of them.')
  }
}

/** The local store could not be opened (the system refused the key): nothing is written until it opens. */
export class LocalStoreUnavailable extends Error {
  constructor(cause?: unknown) {
    super('The local store on this computer cannot be opened.', { cause })
    this.name = 'LocalStoreUnavailable'
  }
}

/**
 * The system keeps a value but no longer opens it for this account: on Windows, what DPAPI sealed
 * before a Windows password reset. Trying again does not help; only starting over does.
 */
export class LocalStoreSealed extends LocalStoreUnavailable {
  constructor() {
    super()
    this.name = 'LocalStoreSealed'
  }
}
