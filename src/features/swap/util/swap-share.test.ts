import { describe, expect, it } from '@jest/globals'

import { isDollarStable, shareUnits, usdValue } from './swap-share'
import { SOL_MINT, USDC_MINT, USDT_MINT } from './swap-sides'

describe('swap shares', () => {
  it('takes a share of what can be spent, cut and never rounded up', () => {
    // 2.4812 SOL held, 0.01 SOL kept for fees: 2.4712 SOL can be spent.
    const spendable = 2_471_200_000n
    expect(shareUnits(spendable, 25)).toBe(617_800_000n)
    expect(shareUnits(spendable, 50)).toBe(1_235_600_000n)
    expect(shareUnits(spendable, 75)).toBe(1_853_400_000n)
    expect(shareUnits(spendable, 100)).toBe(spendable)
    expect(shareUnits(3n, 50)).toBe(1n)
  })

  it('gives no share when nothing can be spent', () => {
    expect(shareUnits(null, 50)).toBeNull()
    expect(shareUnits(0n, 100)).toBeNull()
    expect(shareUnits(-5n, 100)).toBeNull()
    expect(shareUnits(1n, 25)).toBeNull()
  })

  it('knows the dollar stablecoins', () => {
    expect(isDollarStable(USDC_MINT)).toBe(true)
    expect(isDollarStable(USDT_MINT)).toBe(true)
    expect(isDollarStable(SOL_MINT)).toBe(false)
  })

  it('works out dollars only from a real price', () => {
    expect(usdValue(1_235_600_000n, 9, 61.2)).toBeCloseTo(75.618_72, 5)
    expect(usdValue(1_500_000n, 6, 2)).toBeCloseTo(3, 6)
    // A big balance with many decimals keeps its precision.
    expect(usdValue(123_456_789_123_456_789n, 9, 1)).toBeCloseTo(123_456_789.123_456_8, 4)
    expect(usdValue(null, 9, 61.2)).toBeNull()
    expect(usdValue(1n, 9, null)).toBeNull()
    expect(usdValue(1n, 9, 0)).toBeNull()
    expect(usdValue(1n, 9, Number.NaN)).toBeNull()
  })
})
