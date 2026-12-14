import { Platform, useWindowDimensions } from 'react-native'

/** From this width a computer window shows a list and its detail side by side. */
export const WIDE_WINDOW_MIN = 1024

/** True in a computer window at least `WIDE_WINDOW_MIN` wide; a phone never is. */
export function useWideWindow(): boolean {
  const { width } = useWindowDimensions()
  return Platform.OS === 'web' && width >= WIDE_WINDOW_MIN
}
