// `react-native-mmkv` for the web build (metro.config.js resolves the package here on the web only).
// The package's own web version keeps values as plain text in localStorage and refuses an
// encryption key; this one keeps them in EncryptedKV: AES-256-GCM records in IndexedDB.
// Only the part of the MMKV API that LUNKO uses is real; the rest says so instead of pretending.

import type { EncryptedKV } from '../port'
import { localStoreHub } from '../local-store'

export interface Configuration {
  id?: string
  path?: string
  encryptionKey?: string
  readOnly?: boolean
}

export interface Listener {
  remove: () => void
}

export interface MMKV {
  readonly id: string
  readonly length: number
  readonly size: number
  readonly byteSize: number
  readonly isReadOnly: boolean
  readonly isEncrypted: boolean
  set(key: string, value: boolean | string | number | ArrayBuffer): void
  getBoolean(key: string): boolean | undefined
  getString(key: string): string | undefined
  getNumber(key: string): number | undefined
  getBuffer(key: string): ArrayBuffer | undefined
  contains(key: string): boolean
  remove(key: string): boolean
  getAllKeys(): string[]
  clearAll(): void
  recrypt(key: string | undefined): void
  trim(): void
  addOnValueChangedListener(onValueChanged: (key: string) => void): Listener
}

const DEFAULT_ID = 'mmkv.default'

function unsupported(name: string): never {
  throw new Error(`MMKV ${name} is not available in the web build.`)
}

function facade(store: EncryptedKV): MMKV {
  return {
    addOnValueChangedListener: (listener) => store.addOnValueChangedListener(listener),
    get byteSize() {
      return 0
    },
    clearAll: () => store.clearAll(),
    contains: (key) => store.contains(key),
    getAllKeys: () => store.getAllKeys(),
    getBoolean: (key) => store.getBoolean(key),
    getBuffer: () => unsupported('buffers'),
    getNumber: (key) => store.getNumber(key),
    getString: (key) => store.getString(key),
    id: store.id,
    isEncrypted: true,
    isReadOnly: false,
    get length() {
      return store.getAllKeys().length
    },
    recrypt: () => undefined,
    remove: (key) => store.remove(key),
    set(key, value) {
      if (value instanceof ArrayBuffer) unsupported('buffers')
      store.set(key, value)
    },
    get size() {
      return store.getAllKeys().length
    },
    trim: () => undefined,
  }
}

/** The MMKV store `id`; every store of the window shares the one encrypted record store. */
export function createMMKV(configuration?: Configuration): MMKV {
  return facade(localStoreHub().store(configuration?.id ?? DEFAULT_ID))
}

export function existsMMKV(id: string): boolean {
  return localStoreHub().store(id).getAllKeys().length > 0
}

export function deleteMMKV(id: string): boolean {
  const store = localStoreHub().store(id)
  const had = store.getAllKeys().length > 0
  store.clearAll()
  return had
}
