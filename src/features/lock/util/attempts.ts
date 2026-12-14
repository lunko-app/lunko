// How many wrong PINs in a row the lock allows before it pauses, and for how long. There is no wipe after a
// number of tries: a child or a thief would erase someone else's chats.
//
// The pause is measured on the phone's own clock since boot (it counts sleep too), never on the wall clock:
// changing the time or killing the app does not shorten it. A reboot resets that clock, so after a reboot
// the pause starts again from its full length.

export const FREE_TRIES = 5

const SECOND = 1000
const MINUTE = 60 * SECOND
/** Pause after the fifth wrong PIN in a row, then after each further one. */
const PAUSES_MS = [30 * SECOND, MINUTE, 5 * MINUTE, 15 * MINUTE, 60 * MINUTE] as const

export interface AttemptState {
  /** Wrong PINs in a row since the last right one. */
  failures: number
  /** Length of the pause in force, 0 when none. */
  pauseMs: number
  /** End of the pause on the boot clock, valid only within `pauseBoot`. */
  pauseEnd: number
  /** The phone's boot the pause was measured in. */
  pauseBoot: number
}

export interface BootClock {
  /** Milliseconds since this boot, sleep included. */
  elapsed: number
  /** Which boot of the phone this is. */
  boot: number
}

export const NO_ATTEMPTS: AttemptState = Object.freeze({ failures: 0, pauseBoot: 0, pauseEnd: 0, pauseMs: 0 })

/** The pause that follows the given number of wrong PINs in a row. */
export function pauseAfter(failures: number): number {
  if (failures < FREE_TRIES) return 0
  return PAUSES_MS[Math.min(failures - FREE_TRIES, PAUSES_MS.length - 1)]
}

/** Tries left before the first pause; 0 once pauses have begun. */
export function triesLeft(state: AttemptState): number {
  return Math.max(0, FREE_TRIES - state.failures)
}

/** Records one wrong PIN. Called before the PIN is checked, so a killed app still counts the try. */
export function recordWrong(state: AttemptState, now: BootClock): AttemptState {
  const failures = state.failures + 1
  const pauseMs = pauseAfter(failures)
  return { failures, pauseBoot: now.boot, pauseEnd: pauseMs ? now.elapsed + pauseMs : 0, pauseMs }
}

/** A pause measured in another boot starts again from its full length in this one. */
export function carryOverBoot(state: AttemptState, now: BootClock): AttemptState {
  if (!state.pauseMs || state.pauseBoot === now.boot) return state
  return { ...state, pauseBoot: now.boot, pauseEnd: now.elapsed + state.pauseMs }
}

/** Milliseconds until the PIN pad opens again; 0 when it is open. */
export function pauseLeft(state: AttemptState, now: BootClock): number {
  if (!state.pauseMs) return 0
  const current = carryOverBoot(state, now)
  return Math.max(0, current.pauseEnd - now.elapsed)
}
