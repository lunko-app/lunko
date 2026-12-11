import { describe, expect, it } from '@jest/globals'

import type { UsdRate } from '@/features/market/data-access/use-usd-rate'
import { cardMoneyMeta, formatCardCompact, formatCardPrice } from '@/features/market/util/card-currency'

const CARD_SOURCE = {
  asOf: '2026-12-11T10:05:00.000Z',
  attribution: [
    { text: 'Data provided by CoinGecko', url: 'https://www.coingecko.com/' },
    { text: 'On-chain data provided by GeckoTerminal', url: 'https://www.geckoterminal.com/' },
  ],
}

const UAH_RATE: UsdRate = {
  asOf: '2026-12-11T10:02:00.000Z',
  attribution: [{ text: 'Data provided by CoinGecko', url: 'https://www.coingecko.com/' }],
  perUsd: 41.2,
}

describe('Living Card currency formatting (G-12, C-139, T-221)', () => {
  it('formats USD directly without ≈ when the person picked USD', () => {
    expect(formatCardPrice(0.0428, 'usd', null, 'en')).toBe('$0.0428')
    expect(formatCardPrice(141.65, 'usd', null, 'en')).toBe('$141.65')
    expect(formatCardCompact(4_320_000, 'usd', null, 'en')).toBe('$4.32M')
  })

  it('converts prices and pool figures into the person’s currency (₴ UAH) with ≈ and older asOf', () => {
    const price = formatCardPrice(0.0428, 'uah', UAH_RATE, 'uk')
    expect(price).toMatch(/^≈\s*1,76\s*₴$/)

    const pools = formatCardCompact(4_320_000, 'uah', UAH_RATE, 'uk')
    expect(pools).toMatch(/^≈\s*177,98\s*млн\s*₴$/)

    const meta = cardMoneyMeta(CARD_SOURCE, 'uah', UAH_RATE)
    expect(meta.asOf).toBe('2026-12-11T10:02:00.000Z')
    expect(meta.attribution).toHaveLength(2)
  })

  it('falls back cleanly to USD while the local currency rate is still loading, and shows No data for null', () => {
    expect(formatCardPrice(141.65, 'uah', null, 'uk')).toBe('$141,65')
    expect(formatCardPrice(null, 'uah', UAH_RATE, 'uk')).toBe('Немає даних')
  })
})
