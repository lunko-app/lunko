// The web build's local storage, wired once: SecureKV from the desktop shell when the window runs
// inside it (Windows DPAPI), the browser's own protection otherwise; EncryptedKV over IndexedDB with
// its key in that SecureKV. The facades in ./web give the screens the MMKV and expo-secure-store
// they know, so no screen changes for the computer.

import { invoke } from '@tauri-apps/api/core'

import { createEncryptedKVHub, createMemoryRecordStore, type EncryptedKVHub } from './encrypted-kv'
import { createIdbRecordStore } from './idb'
import type { KVRecordStore, SecureKV } from './port'
import { createBrowserSecureKV, createTauriSecureKV } from './secure-kv'

/** True inside the desktop shell: its bridge is there before any script of ours runs. */
export function insideDesktopShell(): boolean {
  return typeof globalThis === 'object' && globalThis !== null && '__TAURI_INTERNALS__' in globalThis
}

let secureKV: SecureKV | null = null
let hub: EncryptedKVHub | null = null

/** The SecureKV of this window: the desktop shell's DPAPI store, or the browser's fallback. */
export function platformSecureKV(): SecureKV {
  secureKV ??= insideDesktopShell()
    ? createTauriSecureKV((command, args) => invoke(command, args))
    : createBrowserSecureKV()
  return secureKV
}

function platformRecords(): KVRecordStore {
  return typeof globalThis.indexedDB === 'undefined' ? createMemoryRecordStore() : createIdbRecordStore()
}

/** The one EncryptedKV hub of this window. */
export function localStoreHub(): EncryptedKVHub {
  hub ??= createEncryptedKVHub({ records: platformRecords(), secureKV: platformSecureKV() })
  return hub
}

/** Replaces the window's stores (tests, and a later surface with its own record store). */
export function configureLocalStore(options: { secureKV: SecureKV; records: KVRecordStore }): EncryptedKVHub {
  secureKV = options.secureKV
  hub = createEncryptedKVHub({ records: options.records, secureKV: options.secureKV })
  return hub
}

/** Opens the local store; the window draws its screens only after this settles. */
export function prepareLocalStore(): Promise<void> {
  return localStoreHub().open()
}

/** Waits until every write so far is on disk, but never longer than `timeoutMs`. */
export async function flushLocalStore(timeoutMs = 1500): Promise<void> {
  await Promise.race([localStoreHub().flush(), new Promise<void>((resolve) => setTimeout(resolve, timeoutMs))])
}
