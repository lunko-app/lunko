import { describe, expect, it } from '@jest/globals'

import {
  fiatInputDecimals,
  fiatToTokenUnits,
  isDollarStable,
  shareUnits,
  targetToPayInput,
  unitsToFiatInput,
  usdValue,
} from './swap-share'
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

  it('converts a typed fiat amount in USD or UAH to exact token units without rounding up', () => {
    // $18.36 at $61.20 / SOL = exact 0.3 SOL (300_000_000 lamports), no IEEE-754 drift.
    expect(fiatToTokenUnits('18.36', 9, 61.2, 1)).toBe(300_000_000n)
    // Ukrainian comma mark and UAH rate (41.5 UAH / USD): 1 245,00 ₴ = $30 = 0.5 SOL at $60 / SOL.
    expect(fiatToTokenUnits('1245,00', 9, 60, 41.5)).toBe(500_000_000n)
    // Micro-cap token at $0.00000042 with 6 decimals: $10 -> 23_809_523_809_523 base units, cut not rounded.
    expect(fiatToTokenUnits('10', 6, 0.000_000_42, 1)).toBe(23_809_523_809_523n)
    expect(fiatToTokenUnits('', 9, 61.2, 1)).toBeNull()
    expect(fiatToTokenUnits('0', 9, 61.2, 1)).toBeNull()
    expect(fiatToTokenUnits('25', 9, null, 1)).toBeNull()
    expect(fiatToTokenUnits('25', 9, 61.2, null)).toBeNull()
  })

  it('formats token units back into an editable fiat input string with language decimal mark', () => {
    expect(unitsToFiatInput(500_000_000n, 9, 60, 1, 'usd', 'en')).toBe('30.00')
    expect(unitsToFiatInput(500_000_000n, 9, 60, 41.5, 'uah', 'uk')).toBe('1245')
    expect(unitsToFiatInput(100_000_000n, 9, 61.25, 1, 'usd', 'uk')).toBe('6,13')
    expect(fiatInputDecimals('usd')).toBe(2)
    expect(fiatInputDecimals('uah')).toBe(2)
    expect(fiatInputDecimals('jpy')).toBe(0)
  })

  it('estimates the pay-side input amount for buy commands like "buy 0.1 SOL" or "buy 100 SKR"', () => {
    // Buy 0.1 SOL at $185.40 / SOL paying USDC ($1) -> 18.54 USDC (18,54 in uk).
    expect(
      targetToPayInput({
        fromDecimals: 6,
        fromMint: USDC_MINT,
        fromUsd: 1,
        lang: 'en',
        targetAmount: '0.1',
        toDecimals: 9,
        toUsd: 185.4,
      }),
    ).toBe('18.54')
    expect(
      targetToPayInput({
        fromDecimals: 6,
        fromMint: USDC_MINT,
        fromUsd: 1,
        lang: 'uk',
        targetAmount: '0,1',
        toDecimals: 9,
        toUsd: 185.4,
      }),
    ).toBe('18,54')
    // Buy 100 SKR at $0.03 / SKR paying SOL ($150 / SOL) -> $3 = 0.02 SOL.
    expect(
      targetToPayInput({
        fromDecimals: 9,
        fromMint: SOL_MINT,
        fromUsd: 150,
        lang: 'en',
        targetAmount: '100',
        toDecimals: 6,
        toUsd: 0.03,
      }),
    ).toBe('0.02')
  })
})
