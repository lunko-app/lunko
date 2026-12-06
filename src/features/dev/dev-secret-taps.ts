/** Seven quick taps turn developer mode on or off. */
export const SECRET_TAPS = 7
const SECRET_WINDOW_MS = 3_000

export interface TapState {
  count: number
  firstAt: number
}

/** Counts one tap of the series; a slow series starts again. */
export function countSecretTap(state: TapState, now: number): { done: boolean; state: TapState } {
  const fresh = state.count === 0 || now - state.firstAt > SECRET_WINDOW_MS
  const next = fresh ? { count: 1, firstAt: now } : { count: state.count + 1, firstAt: state.firstAt }
  if (next.count >= SECRET_TAPS) return { done: true, state: { count: 0, firstAt: 0 } }
  return { done: false, state: next }
}
