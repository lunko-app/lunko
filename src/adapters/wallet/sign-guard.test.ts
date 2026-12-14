import { describe, expect, it, jest } from '@jest/globals'

import { isWalletClosedByPerson } from '@/features/wallet/util/wallet-errors'

import { announceWalletTrip, passSignGuard, SignCancelled, setWalletGuard } from './sign-guard'

describe('sign guard', () => {
  it('lets a signature through once the lock says yes, and announces the trip', async () => {
    const beforeTrip = jest.fn()
    setWalletGuard({ beforeSign: async () => true, beforeTrip })
    await expect(passSignGuard()).resolves.toBeUndefined()
    expect(beforeTrip).toHaveBeenCalledTimes(1)
  })

  it('stops a signature the person cancelled, as a calm wallet no', async () => {
    const beforeTrip = jest.fn()
    setWalletGuard({ beforeSign: async () => false, beforeTrip })
    const error = await passSignGuard().catch((caught: unknown) => caught)
    expect(error).toBeInstanceOf(SignCancelled)
    expect(isWalletClosedByPerson(error)).toBe(true)
    expect(beforeTrip).not.toHaveBeenCalled()
  })

  it('announces a connect without asking the lock', () => {
    const beforeSign = jest.fn(async () => true)
    const beforeTrip = jest.fn()
    setWalletGuard({ beforeSign, beforeTrip })
    announceWalletTrip()
    expect(beforeTrip).toHaveBeenCalledTimes(1)
    expect(beforeSign).not.toHaveBeenCalled()
  })
})
