import type { BarPlacement } from '@/features/my-lunko/util/layout'

// The hiding bar (My LUNKO › Layout › Bar: Always · Hides). In «Hides» the bar folds into a small handle on its own
// edge and comes back by a tap on the handle or a drag from it; in lists it folds while the person scrolls down and
// returns while they scroll up. These are the pure rules; the state lives in src/ui/bar-fold.ts.

export type BarMode = 'always' | 'autohide'
export const BAR_MODES: readonly BarMode[] = ['always', 'autohide']

export type HandleArrow = 'caret-up' | 'caret-down' | 'caret-left' | 'caret-right'

/**
 * The handle's arrow points the way the bar moves next: from a folded bar towards the screen (up from the bottom,
 * down from the top, right from the left edge), from an open bar back to its edge.
 */
export function handleArrow(placement: BarPlacement, folded: boolean): HandleArrow {
  if (placement === 'top') return folded ? 'caret-down' : 'caret-up'
  if (placement === 'side') return folded ? 'caret-right' : 'caret-left'
  return folded ? 'caret-up' : 'caret-down'
}

/** Whether a drag that starts on the folded handle pulls the bar out: away from the bar's edge, far enough. */
export function dragOpensBar(placement: BarPlacement, dx: number, dy: number, min: number): boolean {
  if (placement === 'top') return dy >= min && dy > Math.abs(dx)
  if (placement === 'side') return dx >= min && dx > Math.abs(dy)
  return -dy >= min && -dy > Math.abs(dx)
}

export interface ScrollTrack {
  /** The last content offset seen. */
  readonly lastY: number
  /** How far the list has moved in its current direction since the last turn or the last answer. */
  readonly run: number
}

export const START_TRACK: ScrollTrack = Object.freeze({ lastY: 0, run: 0 })

/**
 * One scroll event: `fold` is true once the list has moved `delta` down in one go, false once it has moved `delta`
 * up or reached its top, and null while the move is still too short to mean anything.
 */
export function trackScroll(
  track: ScrollTrack,
  y: number,
  delta: number,
): { track: ScrollTrack; fold: boolean | null } {
  if (y <= 0) return { fold: false, track: { lastY: Math.max(0, y), run: 0 } }
  const dy = y - track.lastY
  if (dy === 0) return { fold: null, track }
  const sameWay = (dy > 0 && track.run > 0) || (dy < 0 && track.run < 0)
  const run = sameWay ? track.run + dy : dy
  if (run >= delta) return { fold: true, track: { lastY: y, run: 0 } }
  if (run <= -delta) return { fold: false, track: { lastY: y, run: 0 } }
  return { fold: null, track: { lastY: y, run } }
}
