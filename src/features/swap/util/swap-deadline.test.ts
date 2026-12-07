import { describe, expect, it } from '@jest/globals'

import { landingDeadline, pastDeadline } from './swap-deadline'

describe('when a sent swap can no longer land', () => {
  it('waits 150 blocks past the height when the wallet returned, though the provider names an earlier one', () => {
    // The wallet signed with a newer blockhash than the provider's: its own deadline is the later one.
    const deadline = landingDeadline(1_000, 1_100n)
    expect(deadline).toBe(1_250n)
    expect(pastDeadline(1_200n, deadline)).toBe(false)
    expect(pastDeadline(1_250n, deadline)).toBe(false)
    expect(pastDeadline(1_251n, deadline)).toBe(true)
  })

  it('keeps the provider’s height when it is the later one', () => {
    expect(landingDeadline(1_400, 1_100n)).toBe(1_400n)
    expect(landingDeadline(null, 1_100n)).toBe(1_250n)
  })

  it('never says the swap did not happen without the height read when the wallet returned', () => {
    expect(landingDeadline(1_000, null)).toBeNull()
    expect(pastDeadline(10_000_000n, null)).toBe(false)
  })
})
