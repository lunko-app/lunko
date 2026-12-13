// EncryptedKV: the synchronous key-value store the screens know from MMKV, for surfaces whose
// storage is the browser's (the computer's window, later the browser extension). MMKV on the web
// writes plain text into localStorage; this never does.
//
// - Reads come from memory. The store opens once at start: it takes a 32-byte key from SecureKV
//   (made on first run and read back before use), decrypts every record and fills memory.
// - Every write is encrypted with WebCrypto AES-256-GCM, a fresh 96-bit IV per write, and the
//   record id as additional data, so a record cannot be moved to another id.
// - A record id is HMAC-SHA-256 of the store name and the key: the disk shows neither the names
//   nor the values. The AES and HMAC keys come from the stored key through HKDF-SHA-256, and are
//   imported as non-extractable keys; the stored key itself is never kept after opening.
// - A store that cannot open (the system keeps no key, or refuses it) stays in memory only and never
//   writes, so it never overwrites what it could not read. A record that does not decrypt is left as
//   it is.

import {
  type EncryptedKV,
  type KVRecord,
  type KVRecordStore,
  type KVValue,
  LocalStoreUnavailable,
  type SecureKV,
} from './port'

/** Where the key of the local store lives in SecureKV. */
export const LOCAL_STORE_KEY_SLOT = 'lunko.local-store.key.v1'

const PAYLOAD_VERSION = 1
const HKDF_SALT = 'LUNKO local store v1'
const AES_INFO = 'lunko/local-store/aes-256-gcm/v1'
const ID_INFO = 'lunko/local-store/record-id/v1'
const KEY_PATTERN = /^[0-9a-f]{64}$/

export type HubState = 'closed' | 'opening' | 'open' | 'unavailable'

export interface EncryptedKVHub {
  readonly state: HubState
  /** Opens the store once: reads (or makes) its key and decrypts every record into memory. */
  open(): Promise<void>
  /** A named store. Before the hub is open it works in memory; opening fills in what the disk keeps. */
  store(id: string): EncryptedKV
  /** Resolves once every write made so far has reached the record store. */
  flush(): Promise<void>
  /** How many records on disk did not decrypt with this key; they are kept, never overwritten blindly. */
  readonly unreadableRecords: number
}

interface StoredPayload {
  v: typeof PAYLOAD_VERSION
  s: string
  k: string
  t: KVValue['t']
  x: string | number | boolean
}

const encoder = new TextEncoder()
const decoder = new TextDecoder()

function subtle(): SubtleCrypto {
  const value = globalThis.crypto?.subtle
  if (!value) throw new LocalStoreUnavailable(new Error('WebCrypto is unavailable'))
  return value
}

function toHex(bytes: Uint8Array): string {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')
}

function fromHex(hex: string): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(hex.length / 2)
  for (let index = 0; index < bytes.length; index += 1) {
    bytes[index] = Number.parseInt(hex.slice(index * 2, index * 2 + 2), 16)
  }
  return bytes
}

function bytesOf(text: string): Uint8Array<ArrayBuffer> {
  const encoded = encoder.encode(text)
  const copy = new Uint8Array(encoded.length)
  copy.set(encoded)
  return copy
}

function copyBytes(source: Uint8Array): Uint8Array<ArrayBuffer> {
  const copy = new Uint8Array(source.length)
  copy.set(source)
  return copy
}

function valueOf(value: unknown): KVValue {
  if (typeof value === 'string') return { t: 's', v: value }
  if (typeof value === 'number') return { t: 'n', v: value }
  if (typeof value === 'boolean') return { t: 'b', v: value }
  throw new TypeError('EncryptedKV keeps strings, numbers and booleans only.')
}

function parsePayload(text: string): StoredPayload | null {
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    return null
  }
  if (!parsed || typeof parsed !== 'object') return null
  const candidate = parsed as Record<string, unknown>
  if (candidate.v !== PAYLOAD_VERSION || typeof candidate.s !== 'string' || typeof candidate.k !== 'string') return null
  const { t, x } = candidate
  if (t === 's' && typeof x === 'string') return candidate as unknown as StoredPayload
  if (t === 'n' && typeof x === 'number') return candidate as unknown as StoredPayload
  if (t === 'b' && typeof x === 'boolean') return candidate as unknown as StoredPayload
  return null
}

interface DerivedKeys {
  aes: CryptoKey
  id: CryptoKey
}

async function deriveKeys(keyHex: string): Promise<DerivedKeys> {
  const crypto = subtle()
  const base = await crypto.importKey('raw', fromHex(keyHex), 'HKDF', false, ['deriveKey'])
  const salt = bytesOf(HKDF_SALT)
  const aes = await crypto.deriveKey(
    { hash: 'SHA-256', info: bytesOf(AES_INFO), name: 'HKDF', salt },
    base,
    { length: 256, name: 'AES-GCM' },
    false,
    ['encrypt', 'decrypt'],
  )
  const id = await crypto.deriveKey(
    { hash: 'SHA-256', info: bytesOf(ID_INFO), name: 'HKDF', salt },
    base,
    { hash: 'SHA-256', length: 256, name: 'HMAC' },
    false,
    ['sign'],
  )
  return { aes, id }
}

/**
 * The key of the local store from SecureKV, made there on first use and read back before it is
 * used. Throws `LocalStoreUnavailable` when SecureKV fails or does not keep the key.
 */
async function loadOrCreateKey(secureKV: SecureKV, slot: string): Promise<string> {
  try {
    const existing = await secureKV.getItem(slot)
    if (existing !== null) {
      if (!KEY_PATTERN.test(existing)) throw new Error('the stored key has the wrong shape')
      return existing
    }
    const fresh = new Uint8Array(32)
    globalThis.crypto.getRandomValues(fresh)
    const created = toHex(fresh)
    await secureKV.setItem(slot, created)
    const verified = await secureKV.getItem(slot)
    if (verified !== created) throw new Error('the system did not keep the key')
    return verified
  } catch (error) {
    throw error instanceof LocalStoreUnavailable ? error : new LocalStoreUnavailable(error)
  }
}

export interface EncryptedKVHubOptions {
  secureKV: SecureKV
  records: KVRecordStore
  /** Where the key lives in SecureKV; tests and separate surfaces may use their own. */
  keySlot?: string
}

export function createEncryptedKVHub({
  keySlot = LOCAL_STORE_KEY_SLOT,
  records,
  secureKV,
}: EncryptedKVHubOptions): EncryptedKVHub {
  let state: HubState = 'closed'
  let opening: Promise<void> | null = null
  let keys: DerivedKeys | null = null
  let unreadable = 0
  let pending: Promise<void> = Promise.resolve()

  const values = new Map<string, Map<string, KVValue>>()
  /** Keys written before the hub opened: what the disk keeps is older and does not replace them. */
  const touchedBeforeOpen = new Map<string, Set<string>>()
  /** Stores cleared before the hub opened: what the disk keeps for them is dropped on opening. */
  const clearedBeforeOpen = new Set<string>()
  const listeners = new Map<string, Set<(key: string) => void>>()
  const stores = new Map<string, EncryptedKV>()
  /** Writes made before opening, run once the hub is open (and dropped if it cannot open). */
  let queuedBeforeOpen: (() => Promise<void>)[] = []

  function memoryOf(storeId: string): Map<string, KVValue> {
    let map = values.get(storeId)
    if (!map) {
      map = new Map()
      values.set(storeId, map)
    }
    return map
  }

  async function recordId(storeId: string, key: string): Promise<string> {
    if (!keys) throw new LocalStoreUnavailable()
    const mac = await subtle().sign('HMAC', keys.id, bytesOf(`${storeId}\u0000${key}`))
    return toHex(new Uint8Array(mac))
  }

  async function writeRecord(storeId: string, key: string, value: KVValue): Promise<void> {
    if (!keys) throw new LocalStoreUnavailable()
    const id = await recordId(storeId, key)
    const payload: StoredPayload = { k: key, s: storeId, t: value.t, v: PAYLOAD_VERSION, x: value.v }
    const iv = new Uint8Array(12)
    globalThis.crypto.getRandomValues(iv)
    const sealed = await subtle().encrypt(
      { additionalData: bytesOf(id), iv, name: 'AES-GCM' },
      keys.aes,
      bytesOf(JSON.stringify(payload)),
    )
    await records.put({ data: new Uint8Array(sealed), id, iv })
  }

  async function deleteRecord(storeId: string, key: string): Promise<void> {
    await records.delete(await recordId(storeId, key))
  }

  /** Runs disk work in order. A failed write does not stop the ones after it. */
  function enqueue(work: () => Promise<void>): void {
    if (state === 'unavailable') return
    if (state !== 'open') {
      queuedBeforeOpen.push(work)
      return
    }
    pending = pending.then(work).catch(() => undefined)
  }

  function changed(storeId: string, key: string): void {
    if (state !== 'open') {
      let touched = touchedBeforeOpen.get(storeId)
      if (!touched) {
        touched = new Set()
        touchedBeforeOpen.set(storeId, touched)
      }
      touched.add(key)
    }
    for (const listener of listeners.get(storeId) ?? []) {
      try {
        listener(key)
      } catch {
        // A listener's failure never stops a write.
      }
    }
  }

  async function readRecord(record: KVRecord): Promise<StoredPayload | null> {
    if (!keys) return null
    try {
      const opened = await subtle().decrypt(
        { additionalData: bytesOf(record.id), iv: copyBytes(record.iv), name: 'AES-GCM' },
        keys.aes,
        copyBytes(record.data),
      )
      const payload = parsePayload(decoder.decode(opened))
      if (!payload) return null
      // The id must be the one this store and key give: a record cannot speak for another key.
      return (await recordId(payload.s, payload.k)) === record.id ? payload : null
    } catch {
      return null
    }
  }

  async function doOpen(): Promise<void> {
    state = 'opening'
    try {
      const keyHex = await loadOrCreateKey(secureKV, keySlot)
      keys = await deriveKeys(keyHex)
      const stored = await records.readAll()
      for (const record of stored) {
        const payload = await readRecord(record)
        if (!payload) {
          unreadable += 1
          continue
        }
        if (clearedBeforeOpen.has(payload.s)) {
          queuedBeforeOpen.push(() => records.delete(record.id))
          continue
        }
        if (touchedBeforeOpen.get(payload.s)?.has(payload.k)) continue
        memoryOf(payload.s).set(payload.k, valueOf(payload.x))
      }
    } catch (error) {
      state = 'unavailable'
      keys = null
      queuedBeforeOpen = []
      throw error instanceof LocalStoreUnavailable ? error : new LocalStoreUnavailable(error)
    }
    state = 'open'
    const early = queuedBeforeOpen
    queuedBeforeOpen = []
    for (const work of early) enqueue(work)
    touchedBeforeOpen.clear()
    clearedBeforeOpen.clear()
  }

  function makeStore(storeId: string): EncryptedKV {
    const memory = () => memoryOf(storeId)
    const read = (key: string) => memory().get(key)
    return {
      addOnValueChangedListener(listener) {
        let set = listeners.get(storeId)
        if (!set) {
          set = new Set()
          listeners.set(storeId, set)
        }
        set.add(listener)
        return { remove: () => void listeners.get(storeId)?.delete(listener) }
      },
      clearAll() {
        const keysNow = [...memory().keys()]
        memory().clear()
        if (state !== 'open') clearedBeforeOpen.add(storeId)
        for (const key of keysNow) {
          enqueue(() => deleteRecord(storeId, key))
          changed(storeId, key)
        }
      },
      contains: (key) => memory().has(key),
      getAllKeys: () => [...memory().keys()],
      getBoolean(key) {
        const value = read(key)
        return value?.t === 'b' ? value.v : undefined
      },
      getNumber(key) {
        const value = read(key)
        return value?.t === 'n' ? value.v : undefined
      },
      getString(key) {
        const value = read(key)
        return value?.t === 's' ? value.v : undefined
      },
      id: storeId,
      remove(key) {
        const had = memory().delete(key)
        enqueue(() => deleteRecord(storeId, key))
        changed(storeId, key)
        return had
      },
      set(key, raw) {
        const value = valueOf(raw)
        memory().set(key, value)
        enqueue(() => writeRecord(storeId, key, value))
        changed(storeId, key)
      },
    }
  }

  return {
    async flush() {
      await pending
    },
    open() {
      opening ??= doOpen()
      return opening
    },
    get state() {
      return state
    },
    store(id) {
      let store = stores.get(id)
      if (!store) {
        store = makeStore(id)
        stores.set(id, store)
      }
      return store
    },
    get unreadableRecords() {
      return unreadable
    },
  }
}

/** A record store in memory: tests, and a browser that refuses IndexedDB (nothing then outlives the window). */
export function createMemoryRecordStore(): KVRecordStore & { snapshot(): KVRecord[] } {
  const records = new Map<string, KVRecord>()
  return {
    async clear() {
      records.clear()
    },
    async delete(id) {
      records.delete(id)
    },
    async put(record) {
      records.set(record.id, { data: copyBytes(record.data), id: record.id, iv: copyBytes(record.iv) })
    },
    async readAll() {
      return [...records.values()].map((record) => ({ ...record }))
    },
    snapshot() {
      return [...records.values()]
    },
  }
}
