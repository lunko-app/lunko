import { describe, expect, it } from '@jest/globals'

import type { UsdRate } from '@/features/market/data-access/use-usd-rate'
import { cardMoneyMeta, formatCardCompact, formatCardPrice } from '@/features/market/util/card-currency'
import { approxFiat } from '@/i18n/currency'
import { UI_LANGUAGES } from '@/i18n/languages'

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

describe('Living Card currency formatting', () => {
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
    expect(formatCardPrice(141.65, 'uah', null, 'uk')).toBe('141,65\u00A0$')
    expect(formatCardPrice(null, 'uah', UAH_RATE, 'uk')).toBe('Немає даних')
  })

  it('writes a dollar price the way the estimate next to it is written, in every language', () => {
    // A chat shows a token's price ("Seeker · SKR · 0,00841 $") and the estimate of a buy ("≈ 5,52 $") in one
    // conversation: one sign, one place, one decimal mark.
    expect(formatCardPrice(0.00841, 'usd', null, 'uk')).toBe('0,00841\u00A0$')
    expect(approxFiat(5.52, 'usd', 'uk')).toBe('≈ 5,52\u00A0$')
    expect(formatCardPrice(0.00841, 'usd', null, 'en')).toBe('$0.00841')
    expect(approxFiat(5.52, 'usd', 'en')).toBe('≈ $5.52')
    for (const lang of UI_LANGUAGES) {
      const price = formatCardPrice(5.52, 'usd', null, lang)
      expect(`≈ ${price}`).toBe(approxFiat(5.52, 'usd', lang))
    }
  })

  it('writes the pools and the day’s trades in dollars with the sign where the price has it, in every language', () => {
    // One card: "0,000001784 $" for the price, so "185,79 тис. $" in the pools, never "$185,79 тис.".
    expect(formatCardCompact(185_790, 'usd', null, 'uk')).toMatch(/^185,79\s*тис\.\u00A0\$$/)
    expect(formatCardCompact(185_790, 'usd', null, 'en')).toBe('$185.79K')
    expect(formatCardCompact(530, 'usd', null, 'uk')).toBe('530\u00A0$')
    for (const lang of UI_LANGUAGES) {
      const signFirst = formatCardPrice(5.52, 'usd', null, lang).startsWith('$')
      const compact = formatCardCompact(4_320_000, 'usd', null, lang)
      expect(signFirst ? compact.startsWith('$') : compact.endsWith('$')).toBe(true)
      // While the rate of another currency is still loading the card shows dollars, written the same way.
      expect(formatCardCompact(4_320_000, 'uah', null, lang)).toBe(compact)
    }
  })
})
