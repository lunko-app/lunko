import { QueryClientContext } from '@tanstack/react-query'
import { useCallback, useContext, useReducer, useState } from 'react'

import { useWiping } from '@/features/account/data-access/use-wiping'
import { hasUnfinishedWipe, resumeWipe } from '@/features/account/data-access/wipe-phone'

function leftoverNow(): boolean {
  try {
    return hasUnfinishedWipe()
  } catch {
    // No store on this surface (the computer's window, a test): nothing is left from a wipe there.
    return false
  }
}

/**
 * Part of a wipe of this phone did not go through (deleting the account, wiping this phone): the steps left wait
 * for the next start, and an account made before that start drops them for good. The welcome screen says so and
 * lets the person run those steps again right there.
 */
export function useLeftoverWipe(): { leftover: boolean; wipeAgain: () => Promise<void>; working: boolean } {
  const wiping = useWiping()
  // The loaded data to forget, when the screen has the app's data layer (the sign-in preview may not).
  const queryClient = useContext(QueryClientContext)
  const [working, setWorking] = useState(false)
  // Read on every draw: one small synchronous read; a finished retry draws again.
  const [, drawAgain] = useReducer((count: number) => count + 1, 0)
  const leftover = !wiping && leftoverNow()

  const wipeAgain = useCallback(async () => {
    setWorking(true)
    try {
      // The wallet was forgotten by the wipe that left these steps, as at start (early-account.native.ts).
      await resumeWipe({ forgetLoaded: () => queryClient?.clear(), forgetWallet: async () => undefined })
    } catch {
      // What still fails stays marked: the line stays, and the next start tries again.
    } finally {
      setWorking(false)
      drawAgain()
    }
  }, [queryClient])

  return { leftover, wipeAgain, working }
}
