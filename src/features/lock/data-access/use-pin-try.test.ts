import { describe, expect, it, jest } from '@jest/globals'

import { formatWait } from '@/features/lock/data-access/use-pin-try'
import { LOCK_COPY } from '@/features/lock/lock-copy'

jest.mock('@/features/lock/data-access/lock-store', () => ({ appLock: () => ({}) }))
jest.mock('@/features/account/data-access/wipe-phone', () => ({ wipeThisPhone: async () => ({ wiped: true }) }))
jest.mock('@/adapters/wallet', () => ({ useMobileWallet: () => ({}) }))
jest.mock('@/features/lock/data-access/lock-session', () => ({ refreshLockState: () => undefined }))

describe('pause line', () => {
  const copy = LOCK_COPY.en

  it('counts seconds under a minute, rounded up, never zero', () => {
    expect(formatWait(30_000, copy)).toBe('30 s')
    expect(formatWait(29_100, copy)).toBe('30 s')
    expect(formatWait(10, copy)).toBe('1 s')
  })

  it('counts minutes under an hour and hours after', () => {
    expect(formatWait(60_000, copy)).toBe('1 min')
    expect(formatWait(4 * 60_000 + 1, copy)).toBe('5 min')
    expect(formatWait(3_600_000, copy)).toBe('1 h')
  })
})
