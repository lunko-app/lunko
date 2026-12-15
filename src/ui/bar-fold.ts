import { useStore } from '@nanostores/react'
import { atom } from 'nanostores'
import { useCallback, useEffect, useRef } from 'react'
import { AccessibilityInfo, type NativeScrollEvent, type NativeSyntheticEvent } from 'react-native'

import { START_TRACK, type ScrollTrack, trackScroll } from '@/features/my-lunko/util/bar-fold'
import { layout } from '@/ui/look'

// The state of the hiding bar, kept on the phone for this run only. The bar (src/ui/tab-bar.tsx) says whether
// «Hides» is on for the screen in front; a tab screen's list folds and returns it; the handle opens it.

/** True while the bar sits folded into its handle. A run of the app starts folded: that is what «Hides» asked for. */
const $barFolded = atom<boolean>(true)
/** True while «Hides» is on and a tab screen with the bar is in front: only then does a list move the bar. */
const $barAutoHide = atom<boolean>(false)
/** With a screen reader on, the bar moves only by its handle: a bar that slides away under a list confuses. */
const $screenReader = atom<boolean>(false)

export function foldBar() {
  if (!$barFolded.get()) $barFolded.set(true)
}

export function showBar() {
  if ($barFolded.get()) $barFolded.set(false)
}

export function isBarFolded(): boolean {
  return $barFolded.get()
}

export function useBarFolded(): boolean {
  return useStore($barFolded)
}

/** Set by the bar each time it draws, so lists know whether to move it. */
export function setBarAutoHide(on: boolean) {
  if ($barAutoHide.get() !== on) $barAutoHide.set(on)
}

let screenReaderWatched = false

function watchScreenReader() {
  if (screenReaderWatched) return
  screenReaderWatched = true
  AccessibilityInfo.isScreenReaderEnabled?.()
    .then((on) => $screenReader.set(Boolean(on)))
    .catch(() => undefined)
  AccessibilityInfo.addEventListener?.('screenReaderChanged', (on) => $screenReader.set(Boolean(on)))
}

/**
 * The scroll handler of a tab screen's list: in «Hides» it folds the bar while the list goes down and brings it back
 * while the list goes up or reaches its top. Elsewhere it does nothing.
 */
export function useBarFoldOnScroll(): (event: NativeSyntheticEvent<NativeScrollEvent>) => void {
  const track = useRef<ScrollTrack>(START_TRACK)
  useEffect(watchScreenReader, [])
  return useCallback((event: NativeSyntheticEvent<NativeScrollEvent>) => {
    const y = event.nativeEvent.contentOffset.y
    if (!$barAutoHide.get() || $screenReader.get()) {
      track.current = { lastY: Math.max(0, y), run: 0 }
      return
    }
    const step = trackScroll(track.current, y, layout.autoHideScrollDelta)
    track.current = step.track
    if (step.fold === true) foldBar()
    else if (step.fold === false) showBar()
  }, [])
}
