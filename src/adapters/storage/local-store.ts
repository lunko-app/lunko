// The web build's local storage, wired once: SecureKV from the desktop shell when the window runs
// inside it (Windows DPAPI), the browser's own protection otherwise; EncryptedKV over IndexedDB with
// its key in that SecureKV. The facades in ./web give the screens the MMKV and expo-secure-store
// they know, so no screen changes for the computer.

import { invoke } from '@tauri-apps/api/core'
import { atom } from 'nanostores'

import { createEncryptedKVHub, createMemoryRecordStore, type EncryptedKVHub } from './encrypted-kv'
import { createIdbRecordStore } from './idb'
import { type KVRecordStore, LocalStoreSealed, type SecureKV } from './port'
import { createBrowserSecureKV, createTauriSecureKV } from './secure-kv'

/** True inside the desktop shell: its bridge is there before any script of ours runs. */
export function insideDesktopShell(): boolean {
  return typeof globalThis === 'object' && globalThis !== null && '__TAURI_INTERNALS__' in globalThis
}

let secureKV: SecureKV | null = null
let records: KVRecordStore | null = null
let hub: EncryptedKVHub | null = null

/**
 * True once the system kept a value of this window but would not open it (after a Windows password
 * reset): the window then shows only the way to start over on this computer.
 */
export const $localStoreSealed = atom(false)

/** Every read of `kv` that meets a sealed value says so to the window. */
function watchSealed(kv: SecureKV): SecureKV {
  return {
    clear: () => kv.clear(),
    deleteItem: (key) => kv.deleteItem(key),
    async getItem(key) {
      try {
        return await kv.getItem(key)
      } catch (error) {
        if (error instanceof LocalStoreSealed) $localStoreSealed.set(true)
        throw error
      }
    },
    setItem: (key, value) => kv.setItem(key, value),
  }
}

/** The SecureKV of this window: the desktop shell's DPAPI store, or the browser's fallback. */
export function platformSecureKV(): SecureKV {
  secureKV ??= watchSealed(
    insideDesktopShell() ? createTauriSecureKV((command, args) => invoke(command, args)) : createBrowserSecureKV(),
  )
  return secureKV
}

function platformRecords(): KVRecordStore {
  return typeof globalThis.indexedDB === 'undefined' ? createMemoryRecordStore() : createIdbRecordStore()
}

/** The one EncryptedKV hub of this window. */
export function localStoreHub(): EncryptedKVHub {
  records ??= platformRecords()
  hub ??= createEncryptedKVHub({ records, secureKV: platformSecureKV() })
  return hub
}

/** Replaces the window's stores (tests, and a later surface with its own record store). */
export function configureLocalStore(options: { secureKV: SecureKV; records: KVRecordStore }): EncryptedKVHub {
  secureKV = watchSealed(options.secureKV)
  records = options.records
  hub = createEncryptedKVHub({ records: options.records, secureKV })
  return hub
}

/**
 * Starting over on this computer: every secret of the window and every record it wrote go, so the
 * next opening makes a new key and finds an empty store. The window reloads after this.
 */
export async function startOverOnThisComputer(): Promise<void> {
  await platformSecureKV().clear()
  await (records ??= platformRecords()).clear()
}

/** Opens the local store; the window draws its screens only after this settles. */
export function prepareLocalStore(): Promise<void> {
  return localStoreHub().open()
}

/** Waits until every write so far is on disk, but never longer than `timeoutMs`. */
export async function flushLocalStore(timeoutMs = 1500): Promise<void> {
  await Promise.race([localStoreHub().flush(), new Promise<void>((resolve) => setTimeout(resolve, timeoutMs))])
}
