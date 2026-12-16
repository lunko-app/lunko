import { useQueryClient } from '@tanstack/react-query'
import { useCallback, useEffect, useState } from 'react'

import { useMobileWallet } from '@/adapters/wallet'
import { wipeThisPhone } from '@/features/account/data-access/wipe-phone'
import { settleWiped } from '@/features/lock/data-access/lock-gate'
import { refreshLockState } from '@/features/lock/data-access/lock-session'
import { appLock } from '@/features/lock/data-access/lock-store'
import { LOCK_COPY, type LockCopy } from '@/features/lock/lock-copy'
import { useCopy } from '@/i18n/language'

// One try at a PIN pad, the same on every pad that unlocks (entry, Money, signing, the recovery key, the lock's
// settings): a right PIN goes on, a wrong one shakes and says how many tries are left or how long to wait, and
// the duress PIN wipes this phone. The answer takes the same path and time for both PINs.

type Problem = { kind: 'wrong'; triesLeft: number } | { kind: 'paused'; until: number } | { kind: 'failed' }

/** A wait as the pause line says it, rounded up: seconds under a minute, minutes under an hour. */
export function formatWait(ms: number, copy: Pick<LockCopy, 'waitHours' | 'waitMinutes' | 'waitSeconds'>): string {
  if (ms < 60_000) return copy.waitSeconds(Math.max(1, Math.ceil(ms / 1000)))
  if (ms < 3_600_000) return copy.waitMinutes(Math.ceil(ms / 60_000))
  return copy.waitHours(Math.ceil(ms / 3_600_000))
}

/** Wipes this phone the way the duress PIN and «Forgot your PIN?» do: the welcome screen follows once the account is gone. */
export function useWipePhone(): () => Promise<void> {
  const queryClient = useQueryClient()
  const wallet = useMobileWallet()
  return useCallback(async () => {
    try {
      // The account stays: with a recovery key, Edge closes this phone's key beside the wipe.
      await wipeThisPhone(
        { forgetLoaded: () => queryClient.clear(), forgetWallet: () => wallet.disconnect() },
        { leave: true },
      )
    } finally {
      refreshLockState()
      settleWiped()
    }
  }, [queryClient, wallet])
}

function initialProblem(): Problem | null {
  try {
    const left = appLock().pauseLeft()
    return left > 0 ? { kind: 'paused', until: Date.now() + left } : null
  } catch {
    return null
  }
}

export function usePinTry(onUnlocked: (pin: string) => void) {
  const copy = useCopy(LOCK_COPY)
  const wipe = useWipePhone()
  const [busy, setBusy] = useState(false)
  const [wiping, setWiping] = useState(false)
  const [shake, setShake] = useState(0)
  const [problem, setProblem] = useState<Problem | null>(initialProblem)
  const [now, setNow] = useState(() => Date.now())

  useEffect(() => {
    if (problem?.kind !== 'paused') return
    const timer = setInterval(() => {
      const tick = Date.now()
      setNow(tick)
      if (tick >= problem.until) setProblem(null)
    }, 1000)
    return () => clearInterval(timer)
  }, [problem])

  async function submit(pin: string) {
    setBusy(true)
    try {
      const result = await appLock().tryPin(pin)
      if (result.kind === 'pin') {
        setProblem(null)
        setBusy(false)
        onUnlocked(pin)
        return
      }
      if (result.kind === 'duress') {
        setWiping(true)
        await wipe()
        return
      }
      setShake((count) => count + 1)
      const start = Date.now()
      setNow(start)
      if (result.kind === 'paused' || result.pauseMs > 0) setProblem({ kind: 'paused', until: start + result.pauseMs })
      else setProblem({ kind: 'wrong', triesLeft: result.triesLeft })
    } catch {
      setProblem({ kind: 'failed' })
    }
    setBusy(false)
  }

  const paused = problem?.kind === 'paused' && problem.until > now
  let line: string | null = null
  if (problem?.kind === 'wrong') line = copy.wrongPin(problem.triesLeft)
  else if (problem?.kind === 'failed') line = copy.checkFailed
  else if (paused) line = copy.paused(formatWait(problem.until - now, copy))

  return { busy: busy || paused || wiping, line, shake, submit, wiping }
}
