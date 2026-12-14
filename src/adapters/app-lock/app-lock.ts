// The app lock's native helpers (modules/app-lock): the boot clock a PIN pause is measured on, and the first
// steps of «wipe this phone». Without the module (the browser build, tests) the clock falls back to the wall
// clock in one pretend boot and the wipe steps do nothing.

import type { BootClock } from '@/features/lock/util/attempts'

export interface AppLockNative {
  bootClock(): BootClock
  /** Removes every key of the app from the Android Keystore and the secure store's file. */
  wipeKeys(): Promise<number>
  /** Removes the on-device translator's install id and remote settings files. */
  forgetTranslatorFiles(): Promise<number>
}

function loadNative(): AppLockNative | null {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const core = require('expo-modules-core') as {
      requireOptionalNativeModule?: <T>(name: string) => T | null
    }
    return core.requireOptionalNativeModule?.<AppLockNative>('LunkoAppLock') ?? null
  } catch {
    return null
  }
}

const fallback: AppLockNative = {
  bootClock: () => ({ boot: 0, elapsed: Date.now() }),
  forgetTranslatorFiles: async () => 0,
  wipeKeys: async () => 0,
}

let cached: AppLockNative | null | undefined

export function appLockNative(): AppLockNative {
  if (cached === undefined) cached = loadNative()
  return cached ?? fallback
}

/** True when the phone has the native module, so key wiping really happens. */
export function hasAppLockNative(): boolean {
  if (cached === undefined) cached = loadNative()
  return cached !== null
}
