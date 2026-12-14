import { useFocusEffect } from 'expo-router'
import { useCallback, useEffect } from 'react'
import { Platform } from 'react-native'

import {
  describeScreenShield,
  type ScreenShieldCapabilities,
  type ScreenShieldPlatform,
  type ScreenShieldPort,
} from './port'

interface OptionalNativeScreenCapture {
  preventScreenCaptureAsync?: (key?: string) => Promise<void>
  allowScreenCaptureAsync?: (key?: string) => Promise<void>
  setFlagSecure?: (enabled: boolean) => void
  setRecentsHidden?: (hidden: boolean) => void
}

function loadOptionalNativeShield(): OptionalNativeScreenCapture | null {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const core = require('expo-modules-core') as {
      requireOptionalNativeModule?: <T>(name: string) => T | null
    }
    if (typeof core.requireOptionalNativeModule !== 'function') return null
    return (
      core.requireOptionalNativeModule<OptionalNativeScreenCapture>('LunkoScreenShield') ??
      core.requireOptionalNativeModule<OptionalNativeScreenCapture>('ExpoScreenCapture') ??
      null
    )
  } catch {
    return null
  }
}

function currentPlatform(): ScreenShieldPlatform {
  if (Platform.OS === 'android') return 'android'
  if (Platform.OS === 'ios') return 'ios'
  return 'web'
}

export function createScreenShield(
  platformOverride?: ScreenShieldPlatform,
  nativeModuleOverride?: OptionalNativeScreenCapture | null,
): ScreenShieldPort {
  const activeTags = new Set<string>()
  const resolveNative = () => (nativeModuleOverride !== undefined ? nativeModuleOverride : loadOptionalNativeShield())

  function syncNative(enabled: boolean) {
    const mod = resolveNative()
    if (!mod) return
    try {
      if (typeof mod.setFlagSecure === 'function') {
        mod.setFlagSecure(enabled)
      } else if (enabled && typeof mod.preventScreenCaptureAsync === 'function') {
        void mod.preventScreenCaptureAsync('lunko-nothing-leaves').catch(() => undefined)
      } else if (!enabled && typeof mod.allowScreenCaptureAsync === 'function') {
        void mod.allowScreenCaptureAsync('lunko-nothing-leaves').catch(() => undefined)
      }
    } catch {
      // In-app copy/forward suppression remains active even when the host binary has no native capture module.
    }
  }

  return {
    acquire(tag: string) {
      const wasActive = activeTags.size > 0
      activeTags.add(tag)
      if (!wasActive && activeTags.size > 0) syncNative(true)
    },
    getCapabilities(active: boolean): ScreenShieldCapabilities {
      return describeScreenShield(platformOverride ?? currentPlatform(), active)
    },
    isActive() {
      return activeTags.size > 0
    },
    release(tag: string) {
      const wasActive = activeTags.size > 0
      activeTags.delete(tag)
      if (wasActive && activeTags.size === 0) syncNative(false)
    },
  }
}

export const screenShield = createScreenShield()

/** Activates «Nothing leaves» while a protected chat, channel or voice room is mounted. */
export function useScreenShield(active: boolean, scopeId: string): ScreenShieldCapabilities {
  useEffect(() => {
    if (!active) return
    const tag = `space:${scopeId}`
    screenShield.acquire(tag)
    return () => {
      screenShield.release(tag)
    }
  }, [active, scopeId])

  return screenShield.getCapabilities(active)
}

/**
 * Keeps a sensitive screen out of screenshots, recordings and the app switcher while it is mounted:
 * the recovery key. On Android the window gets `FLAG_SECURE`.
 */
export function useShieldedScreen(tag: string): void {
  useEffect(() => {
    const scoped = `screen:${tag}`
    screenShield.acquire(scoped)
    return () => {
      screenShield.release(scoped)
    }
  }, [tag])
}

/**
 * The same protection while a screen is focused rather than mounted: a tab such as Money stays mounted
 * when the person moves on, and a shield held on mount would black out the next tab too.
 */
export function useShieldedFocus(tag: string): void {
  useFocusEffect(
    useCallback(() => {
      const scoped = `screen:${tag}`
      screenShield.acquire(scoped)
      return () => {
        screenShield.release(scoped)
      }
    }, [tag]),
  )
}

/** With the app lock on, the recent-apps list shows LUNKO without its content (Android 13 and newer). */
export function setRecentsHidden(hidden: boolean): void {
  if (Platform.OS !== 'android') return
  try {
    loadOptionalNativeShield()?.setRecentsHidden?.(hidden)
  } catch {
    // An older binary without the switch keeps the system thumbnail.
  }
}

/** The same protection while `active` holds: a payment review open in a chat or a sheet. */
export function useShieldWhile(active: boolean, tag: string): void {
  useEffect(() => {
    if (!active) return
    const scoped = `screen:${tag}`
    screenShield.acquire(scoped)
    return () => {
      screenShield.release(scoped)
    }
  }, [active, tag])
}
