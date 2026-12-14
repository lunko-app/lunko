import { atom } from 'nanostores'

import { findableOnEdge } from '@/features/account/data-access/edge-account'
import { formatError } from '@/features/wallet/util/format-error'

// «Findable by handle»: the switch lives on Lunko Edge with the account, off until the person turns it
// on, so wiping this phone or a new phone never loses it. The phone keeps only what Edge said in this
// run; until Edge has answered, the switch waits instead of guessing.

export interface FindableState {
  /** What Edge said last, or what the person just chose while Edge answers. */
  on: boolean
  /** Edge has answered in this run. */
  known: boolean
  /** A read has ended in this run, answered or not: until then the switch waits. */
  asked: boolean
  /** A read or a change is on its way. */
  busy: boolean
  /** The person's last change did not reach Edge: the switch went back. */
  failed: boolean
}

const NOTHING_KNOWN: FindableState = { asked: false, busy: false, failed: false, known: false, on: false }

export const $findable = atom<FindableState>(NOTHING_KNOWN)

/** Asks Edge once a run; a read that failed is asked again the next time the switch is shown. */
export async function readFindable(): Promise<void> {
  const state = $findable.get()
  if (state.known || state.busy) return
  $findable.set({ ...state, busy: true })
  try {
    const on = await findableOnEdge()
    $findable.set({ asked: true, busy: false, failed: false, known: true, on })
  } catch (error) {
    console.warn('[findable] not read:', formatError(error))
    $findable.set({ ...$findable.get(), asked: true, busy: false })
  }
}

/** The person's tap: the switch moves at once and goes back if Edge did not take the change. */
export async function setFindable(on: boolean): Promise<void> {
  const before = $findable.get()
  if (before.busy) return
  $findable.set({ ...before, busy: true, failed: false, on })
  try {
    const now = await findableOnEdge(on)
    $findable.set({ asked: true, busy: false, failed: false, known: true, on: now })
  } catch (error) {
    console.warn('[findable] not changed:', formatError(error))
    $findable.set({ ...before, busy: false, failed: true })
  }
}

/** Another account on this phone starts with nothing known. */
export function forgetFindable(): void {
  $findable.set(NOTHING_KNOWN)
}
