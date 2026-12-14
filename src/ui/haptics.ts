import { Platform } from 'react-native'

import { TOKENS } from '@/ui/tokens.generated'

// Haptics from the motion register (tokens `haptic`): one place that knows the library, so a screen
// asks for a meaning ("a tap on a choice"), never for a motor pattern. A build made before the
// haptics module was in it has no native half: the call then does nothing, and nothing breaks.

type HapticsModule = typeof import('expo-haptics')

let loaded: HapticsModule | null | undefined

function haptics(): HapticsModule | null {
  if (loaded !== undefined) return loaded
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    loaded = require('expo-haptics') as HapticsModule
  } catch {
    loaded = null
  }
  return loaded
}

/** `haptic.tap` ("selection"): a light tick when a choice changes, such as a share chip or a chart range. */
export function tapHaptic(): void {
  if (TOKENS.haptic.tap !== 'selection') return
  const module = haptics()
  if (!module) return
  if (Platform.OS !== 'android') {
    module.selectionAsync().catch(() => undefined)
    return
  }
  // Android's own feedback for a choice needs no vibration permission and follows the system setting.
  // The choice tick came in Android 14; before it, the clock tick is the nearest.
  module
    .performAndroidHapticsAsync(module.AndroidHaptics.Segment_Tick)
    .catch(() => module.performAndroidHapticsAsync(module.AndroidHaptics.Clock_Tick))
    .catch(() => undefined)
}

/** `haptic.error`: a wrong PIN. Android's reject feedback came in Android 11; before it, a long press. */
export function errorHaptic(): void {
  if (TOKENS.haptic.error !== 'notificationError') return
  const module = haptics()
  if (!module) return
  if (Platform.OS !== 'android') {
    module.notificationAsync(module.NotificationFeedbackType.Error).catch(() => undefined)
    return
  }
  module
    .performAndroidHapticsAsync(module.AndroidHaptics.Reject)
    .catch(() => module.performAndroidHapticsAsync(module.AndroidHaptics.Long_Press))
    .catch(() => undefined)
}
