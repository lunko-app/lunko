// The app lock on the phone: the secure store for the tags, the open store `lunko-lock` for the tries and
// settings, the boot clock from the app-lock module and scrypt from the platform crypto library (native
// OpenSSL off the JavaScript thread).

import * as SecureStore from 'expo-secure-store'
import { createMMKV } from 'react-native-mmkv'

import { appLockNative } from '@/adapters/app-lock/app-lock'
import { createLockCore, LOCK_STORE_ID, type LockCore } from '@/features/lock/data-access/lock-core'
import { type DeriveTag, SCRYPT_PARAMS, TAG_BYTES } from '@/features/lock/util/pin-verifier'

const deriveWithScrypt: DeriveTag = (pin, salt) =>
  new Promise((resolve, reject) => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const quick = require('react-native-quick-crypto') as {
      scrypt(
        password: string,
        salt: Uint8Array,
        keylen: number,
        options: typeof SCRYPT_PARAMS,
        callback: (error: Error | null, key?: ArrayLike<number>) => void,
      ): void
    }
    quick.scrypt(pin, salt, TAG_BYTES, SCRYPT_PARAMS, (error, key) => {
      if (error || !key) reject(error ?? new Error('No key derived'))
      else resolve(Uint8Array.from(key))
    })
  })

let core: LockCore | null = null

/** The phone's app lock, created on first use. */
export function appLock(): LockCore {
  if (core) return core
  const prefs = createMMKV({ id: LOCK_STORE_ID })
  core = createLockCore({
    clock: () => appLockNative().bootClock(),
    derive: deriveWithScrypt,
    prefs: {
      getString: (key) => prefs.getString(key),
      remove: (key) => {
        prefs.remove(key)
      },
      set: (key, value) => prefs.set(key, value),
    },
    random: (bytes) => globalThis.crypto.getRandomValues(new Uint8Array(bytes)),
    secure: {
      get: (key) => SecureStore.getItem(key),
      remove: (key) => SecureStore.deleteItemAsync(key),
      set: (key, value) => SecureStore.setItemAsync(key, value),
    },
  })
  return core
}

/** Forgets the cached instance after a wipe, so the next use reads the emptied stores. */
export function forgetAppLock(): void {
  core = null
}
