// SecureKV implementations for surfaces without a phone keystore.
//
// - Desktop shell (Tauri): three commands of our own Rust process, `secure_kv_get`, `secure_kv_set` and
//   `secure_kv_delete`. On Windows each value is sealed with DPAPI (CryptProtectData) for the
//   signed-in Windows account and kept as a file in the app's own local data folder; the window
//   never sees the sealed bytes or the folder.
// - A browser without the shell: values are encrypted with an AES-256-GCM key that the browser keeps
//   in IndexedDB as a non-extractable CryptoKey; the key bytes never reach script. This is the
//   browser's protection, weaker than the system's, and only for running the same build in a browser.
// - Memory: tests.

import { idbClear, idbDelete, idbGet, idbPut, openIdb } from './idb'
import { assertSecureKey, LocalStoreSealed, LocalStoreUnavailable, type SecureKV, SECURE_VALUE_MAX_BYTES } from './port'

export type TauriInvoke = (command: string, args: Record<string, unknown>) => Promise<unknown>

function assertValue(value: string): void {
  if (typeof value !== 'string') throw new TypeError('SecureKV keeps strings only.')
  if (new TextEncoder().encode(value).length > SECURE_VALUE_MAX_BYTES) {
    throw new RangeError('SecureKV values are small secrets, at most 64 KiB.')
  }
}

/** The shell's one word for a value Windows no longer opens for this account (see secure_kv.rs). */
const SEALED_ANSWER = 'sealed'

/** SecureKV over the desktop shell's commands (Windows DPAPI). */
export function createTauriSecureKV(invoke: TauriInvoke): SecureKV {
  return {
    async clear() {
      await invoke('secure_kv_clear', {})
    },
    async deleteItem(key) {
      assertSecureKey(key)
      await invoke('secure_kv_delete', { key })
    },
    async getItem(key) {
      assertSecureKey(key)
      let value: unknown
      try {
        value = await invoke('secure_kv_get', { key })
      } catch (error) {
        throw error === SEALED_ANSWER ? new LocalStoreSealed() : error
      }
      return typeof value === 'string' ? value : null
    },
    async setItem(key, value) {
      assertSecureKey(key)
      assertValue(value)
      await invoke('secure_kv_set', { key, value })
    },
  }
}

const BROWSER_DB = 'lunko-secure-kv'
const BROWSER_STORE = 'secrets'
const WRAP_KEY_ID = '\u0000wrap-key.v1'

interface SealedValue {
  iv: Uint8Array
  data: Uint8Array
}

function copyBytes(source: Uint8Array): Uint8Array<ArrayBuffer> {
  const copy = new Uint8Array(source.length)
  copy.set(source)
  return copy
}

/** A CryptoKey for AES-GCM, as IndexedDB hands it back (checked by shape: it may come from another realm). */
function isAesKey(value: unknown): value is CryptoKey {
  if (typeof value !== 'object' || value === null) return false
  const key = value as Partial<CryptoKey>
  return key.type === 'secret' && key.algorithm?.name === 'AES-GCM' && Array.isArray(key.usages)
}

/** SecureKV in a browser without the shell: AES-256-GCM under a non-extractable key kept by IndexedDB. */
export function createBrowserSecureKV(factory: IDBFactory = globalThis.indexedDB): SecureKV {
  let db: Promise<IDBDatabase> | null = null
  let wrapKey: Promise<CryptoKey> | null = null
  const database = () => (db ??= openIdb(factory, BROWSER_DB, BROWSER_STORE))

  async function loadWrapKey(): Promise<CryptoKey> {
    const handle = await database()
    const existing = await idbGet<unknown>(handle, BROWSER_STORE, WRAP_KEY_ID)
    // A record that is not a usable key cannot open what it sealed: say so, never make a new key over it.
    if (existing !== undefined) {
      if (isAesKey(existing)) return existing
      throw new LocalStoreUnavailable()
    }
    const created = await globalThis.crypto.subtle.generateKey({ length: 256, name: 'AES-GCM' }, false, [
      'encrypt',
      'decrypt',
    ])
    await idbPut(handle, BROWSER_STORE, WRAP_KEY_ID, created)
    return created
  }
  const key = () => (wrapKey ??= loadWrapKey())

  return {
    async clear() {
      await idbClear(await database(), BROWSER_STORE)
      wrapKey = null
    },
    async deleteItem(name) {
      assertSecureKey(name)
      await idbDelete(await database(), BROWSER_STORE, name)
    },
    async getItem(name) {
      assertSecureKey(name)
      const sealed = await idbGet<SealedValue>(await database(), BROWSER_STORE, name)
      if (!sealed) return null
      const opened = await globalThis.crypto.subtle.decrypt(
        { additionalData: new TextEncoder().encode(name), iv: copyBytes(sealed.iv), name: 'AES-GCM' },
        await key(),
        copyBytes(sealed.data),
      )
      return new TextDecoder().decode(opened)
    },
    async setItem(name, value) {
      assertSecureKey(name)
      assertValue(value)
      const iv = new Uint8Array(12)
      globalThis.crypto.getRandomValues(iv)
      const data = await globalThis.crypto.subtle.encrypt(
        { additionalData: new TextEncoder().encode(name), iv, name: 'AES-GCM' },
        await key(),
        new TextEncoder().encode(value),
      )
      const sealed: SealedValue = { data: new Uint8Array(data), iv }
      await idbPut(await database(), BROWSER_STORE, name, sealed)
    },
  }
}

/** SecureKV in memory, for tests. */
export function createMemorySecureKV(seed: Record<string, string> = {}): SecureKV & { dump(): Map<string, string> } {
  const values = new Map(Object.entries(seed))
  return {
    async clear() {
      values.clear()
    },
    async deleteItem(name) {
      assertSecureKey(name)
      values.delete(name)
    },
    dump: () => new Map(values),
    async getItem(name) {
      assertSecureKey(name)
      return values.get(name) ?? null
    },
    async setItem(name, value) {
      assertSecureKey(name)
      assertValue(value)
      values.set(name, value)
    },
  }
}
