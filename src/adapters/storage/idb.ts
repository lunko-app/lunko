// Small IndexedDB helpers for the web build's local stores. Only opaque records go through here:
// encrypted values and, for the browser fallback of SecureKV, a non-extractable CryptoKey.

import type { KVRecord, KVRecordStore } from './port'

function request<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error ?? new Error('IndexedDB request failed'))
  })
}

function done(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve()
    tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted'))
    tx.onerror = () => reject(tx.error ?? new Error('IndexedDB transaction failed'))
  })
}

/** Opens (and on first use creates) a database with one object store keyed out of line. */
export function openIdb(factory: IDBFactory | undefined, name: string, store: string): Promise<IDBDatabase> {
  if (!factory) return Promise.reject(new Error('IndexedDB is unavailable'))
  return new Promise((resolve, reject) => {
    const req = factory.open(name, 1)
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(store)) req.result.createObjectStore(store)
    }
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error ?? new Error('IndexedDB did not open'))
    req.onblocked = () => reject(new Error('IndexedDB is held by another window'))
  })
}

export async function idbGet<T>(db: IDBDatabase, store: string, key: string): Promise<T | undefined> {
  const tx = db.transaction(store, 'readonly')
  const value = await request<T | undefined>(tx.objectStore(store).get(key) as IDBRequest<T | undefined>)
  await done(tx)
  return value
}

export async function idbPut(db: IDBDatabase, store: string, key: string, value: unknown): Promise<void> {
  const tx = db.transaction(store, 'readwrite')
  tx.objectStore(store).put(value, key)
  await done(tx)
}

export async function idbDelete(db: IDBDatabase, store: string, key: string): Promise<void> {
  const tx = db.transaction(store, 'readwrite')
  tx.objectStore(store).delete(key)
  await done(tx)
}

export async function idbClear(db: IDBDatabase, store: string): Promise<void> {
  const tx = db.transaction(store, 'readwrite')
  tx.objectStore(store).clear()
  await done(tx)
}

const RECORDS_DB = 'lunko-local-store'
const RECORDS_STORE = 'records'

interface StoredRecord {
  iv: Uint8Array
  data: Uint8Array
}

/** EncryptedKV's records in IndexedDB: the record id is the key, the value holds only IV and ciphertext. */
export function createIdbRecordStore(factory: IDBFactory | undefined = globalThis.indexedDB): KVRecordStore {
  let db: Promise<IDBDatabase> | null = null
  const database = () => (db ??= openIdb(factory, RECORDS_DB, RECORDS_STORE))
  return {
    async clear() {
      await idbClear(await database(), RECORDS_STORE)
    },
    async delete(id) {
      await idbDelete(await database(), RECORDS_STORE, id)
    },
    async put(record: KVRecord) {
      const value: StoredRecord = { data: record.data, iv: record.iv }
      await idbPut(await database(), RECORDS_STORE, record.id, value)
    },
    async readAll() {
      const handle = await database()
      const tx = handle.transaction(RECORDS_STORE, 'readonly')
      const store = tx.objectStore(RECORDS_STORE)
      const [ids, values] = await Promise.all([
        request(store.getAllKeys()),
        request(store.getAll() as IDBRequest<StoredRecord[]>),
      ])
      await done(tx)
      const out: KVRecord[] = []
      ids.forEach((id, index) => {
        const value = values[index]
        if (typeof id !== 'string' || !value?.iv || !value?.data) return
        out.push({ data: new Uint8Array(value.data), id, iv: new Uint8Array(value.iv) })
      })
      return out
    },
  }
}

/** The names of the web build's IndexedDB databases, for audits and account deletion. */
export const LOCAL_DATABASES = { records: RECORDS_DB, secureFallback: 'lunko-secure-kv' } as const
