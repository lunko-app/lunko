// Where the app lock asks: one lock layer above every screen, raised on a cold start, on a return from the
// background after the chosen time, on entering Money, before a signature outside Money, before the recovery key
// and before the lock's own settings. Callers ask with `requireUnlock(purpose)` and get true once the person unlocked, false
// when they cancelled. With the lock off every ask is a yes at once.
//
// Money keeps its unlock while the person stays there: the session ends on another tab or in the background. A
// signature inside that visit does not ask again, the wallet asks its own; a signature from a chat asks once.

import { atom } from 'nanostores'

import { appLock } from '@/features/lock/data-access/lock-store'

/** Why the layer is up: the line under the PIN pad and the title of the fingerprint window follow it. */
export type UnlockPurpose = 'open' | 'money' | 'sign' | 'key' | 'settings'

export interface LockLayer {
  purpose: UnlockPurpose
  /** The entry lock cannot be cancelled; every other ask can. */
  cancellable: boolean
}

export const $lockLayer = atom<LockLayer | null>(null)

interface Waiter {
  purpose: UnlockPurpose
  resolve: (unlocked: boolean) => void
}

let waiters: Waiter[] = []
let moneyOpen = false

function show(): void {
  const first = waiters.find((waiter) => waiter.purpose === 'open') ?? waiters[0]
  if (!first) {
    $lockLayer.set(null)
    return
  }
  $lockLayer.set({ cancellable: first.purpose !== 'open', purpose: first.purpose })
}

function lockOn(): boolean {
  try {
    return appLock().isOn()
  } catch {
    return false
  }
}

/** Asks for the PIN or fingerprint for `purpose`. True at once when the lock is off. */
export function requireUnlock(purpose: Exclude<UnlockPurpose, 'open'>): Promise<boolean> {
  if (!lockOn()) return Promise.resolve(true)
  if ((purpose === 'money' || purpose === 'sign') && moneyOpen) return Promise.resolve(true)
  return new Promise((resolve) => {
    waiters.push({ purpose, resolve })
    show()
  })
}

/** Raises the entry lock (a cold start, a return after the chosen time). Nothing happens with the lock off. */
export function lockEntry(): void {
  if (!lockOn()) return
  moneyOpen = false
  if (!waiters.some((waiter) => waiter.purpose === 'open')) waiters.push({ purpose: 'open', resolve: () => undefined })
  show()
}

/** The person unlocked: every ask waiting is a yes. Money opened with them stays open while the person is there. */
export function settleUnlocked(): void {
  const settled = waiters
  waiters = []
  if (settled.some((waiter) => waiter.purpose === 'money')) moneyOpen = true
  $lockLayer.set(null)
  for (const waiter of settled) waiter.resolve(true)
}

/** The person cancelled: the ask on view is a no; the entry lock stays. */
export function settleCancelled(): void {
  const open = waiters.filter((waiter) => waiter.purpose === 'open')
  const cancelled = waiters.filter((waiter) => waiter.purpose !== 'open')
  waiters = open
  show()
  for (const waiter of cancelled) waiter.resolve(false)
}

/** A wipe: every ask is a no and the layer goes (the welcome screen follows). */
export function settleWiped(): void {
  const settled = waiters
  waiters = []
  moneyOpen = false
  $lockLayer.set(null)
  for (const waiter of settled) waiter.resolve(false)
}

/** The person left Money (another tab) or the app: the next visit to Money asks again. */
export function endMoneySession(): void {
  moneyOpen = false
}

/** Whether the person is inside an unlocked Money visit. */
export function moneySessionOpen(): boolean {
  return moneyOpen
}
