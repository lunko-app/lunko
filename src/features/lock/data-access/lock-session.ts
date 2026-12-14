// The lock while the app runs: the state screens read, the cover drawn when the app leaves, and the entry lock
// on a cold start and on a return after the chosen time. A trip to the wallet app (or to the system fingerprint
// window) is announced first, so coming back from it does not lock LUNKO again in the middle of a payment.

import { atom } from 'nanostores'
import { AppState, type AppStateStatus } from 'react-native'

import { setWalletGuard } from '@/adapters/wallet/sign-guard'
import { setRecentsHidden } from '@/adapters/screen-shield'
import { type AutoLock, DEFAULT_AUTO_LOCK } from '@/features/lock/data-access/lock-core'
import { $lockLayer, endMoneySession, lockEntry, requireUnlock } from '@/features/lock/data-access/lock-gate'
import { appLock } from '@/features/lock/data-access/lock-store'
import { $screenLocked } from '@/ui/screen-locked'

export interface LockState {
  on: boolean
  bio: boolean
  duress: boolean
  keyChecked: boolean
  autoLock: AutoLock
}

const OFF: LockState = { autoLock: DEFAULT_AUTO_LOCK, bio: false, duress: false, keyChecked: false, on: false }

export const $lockState = atom<LockState>(OFF)

/** While the app is away with the lock on, a plain cover hides what was on screen. */
export const $lockCover = atom(false)

/** A trip announced this long before the app leaves counts as the trip. */
const TRIP_GRACE_MS = 5_000
/** A trip longer than this is a person who left: the usual rule applies on return. */
const TRIP_MAX_MS = 5 * 60_000

/** Reads the lock again after a change (and at start); screens follow `$lockState`. */
export function refreshLockState(): LockState {
  let next = OFF
  try {
    const lock = appLock()
    if (lock.isOn()) {
      const meta = lock.meta()
      next = {
        autoLock: lock.autoLock(),
        bio: lock.bioOn() && meta.bio !== null,
        duress: meta.duress,
        keyChecked: meta.keyChecked,
        on: true,
      }
    }
  } catch {
    next = OFF
  }
  $lockState.set(next)
  setRecentsHidden(next.on)
  return next
}

let tripAt = 0
let inTrip = false
let awayAt = 0
let away = false

/** The app is about to open the wallet or the system fingerprint window: the return is not a new entry. */
export function expectTrip(): void {
  tripAt = Date.now()
}

function onAppState(state: AppStateStatus): void {
  if (state === 'background') {
    if (away) return
    away = true
    awayAt = Date.now()
    if (awayAt - tripAt < TRIP_GRACE_MS) {
      inTrip = true
      return
    }
    endMoneySession()
    if (!$lockState.get().on) return
    try {
      appLock().noteLeft()
    } catch {
      // Without the note the return locks: the safe side.
    }
    $lockCover.set(true)
    return
  }
  if (state !== 'active' || !away) return
  away = false
  const wasTrip = inTrip
  inTrip = false
  tripAt = 0
  if (!$lockState.get().on) {
    $lockCover.set(false)
    return
  }
  if (wasTrip) {
    if (Date.now() - awayAt > TRIP_MAX_MS) lockEntry()
  } else {
    let locked = true
    try {
      locked = appLock().lockedOnReturn()
    } catch {
      locked = true
    }
    if (locked) lockEntry()
  }
  $lockCover.set(false)
}

let started = false

/** Starts the lock for this run: the cold-start lock, the return rule and the check before every signature. */
export function startLockSession(): void {
  if (started) return
  started = true
  setWalletGuard({ beforeSign: () => requireUnlock('sign'), beforeTrip: expectTrip })
  const cover = () => $screenLocked.set($lockLayer.get() !== null || $lockCover.get())
  $lockLayer.listen(cover)
  $lockCover.listen(cover)
  if (refreshLockState().on) lockEntry()
  AppState.addEventListener('change', onAppState)
}
