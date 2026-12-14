import { useQuery } from '@tanstack/react-query'

import { coinPricesQuery } from '@/features/market/data-access/coin-prices'
import { type Attribution, type EdgeAnswer, numberOf, objectOf } from '@/features/market/data-access/market-edge'
import { approxFiat, type FiatCurrency, fiatMinimum } from '@/i18n/currency'
import type { UiLanguage } from '@/i18n/languages'

// One dollar in the person's currency, from the price of USD Coin in both, from Lunko Edge. Every
// estimate made from a dollar price — a token, a stock, a swap, a chart — goes through it. In dollars
// nothing is asked: the rate is one.

export interface UsdRate {
  perUsd: number
  /** Empty for the dollar itself: no price stands behind it. */
  asOf: string
  attribution: Attribution[]
}

export const DOLLAR: UsdRate = { asOf: '', attribution: [], perUsd: 1 }

/** An amount in the person's currency, with the time and the sources of the prices behind it. */
export interface FiatAmount {
  value: number
  currency: FiatCurrency
  asOf: string
  attribution: Attribution[]
}

export function usdRateFrom(answer: EdgeAnswer, currency: FiatCurrency): UsdRate | null {
  if (currency === 'usd') return DOLLAR
  const coin = objectOf(objectOf(answer.data)['usd-coin'])
  const local = numberOf(coin[currency])
  const usd = numberOf(coin.usd)
  if (local === null || usd === null || usd <= 0) return null
  return { asOf: answer.asOf, attribution: answer.attribution ?? [], perUsd: local / usd }
}

/** The rate rides on the coin prices in the person's currency: the same request as every «≈» of a coin. */
export function usdRateQuery(currency: FiatCurrency) {
  return {
    ...coinPricesQuery(currency),
    enabled: currency !== 'usd',
    select: (answer: EdgeAnswer) => usdRateFrom(answer, currency),
  }
}

/** The rate for the currency, or null while it loads; the dollar's at once. */
export function useUsdRate(currency: FiatCurrency, enabled = true): UsdRate | null {
  const rate = useQuery({ ...usdRateQuery(currency), enabled: enabled && currency !== 'usd' })
  return currency === 'usd' ? DOLLAR : (rate.data ?? null)
}

/** A dollar amount in the person's currency; the older of the two times, every source once. */
export function fiatFromUsd(
  usd: number,
  source: { asOf: string; attribution: Attribution[] },
  rate: UsdRate | null,
  currency: FiatCurrency,
): FiatAmount | null {
  if (!rate || !Number.isFinite(usd)) return null
  const attribution = [...source.attribution, ...rate.attribution].filter(
    (line, index, all) => all.findIndex((other) => other.url === line.url) === index,
  )
  // The estimate is no fresher than either price behind it.
  const asOf = rate.asOf && rate.asOf < source.asOf ? rate.asOf : source.asOf
  return { asOf, attribution, currency, value: usd * rate.perUsd }
}

/**
 * The "≈" under a dollar price on the chart, in the person's currency: none in dollars, where it would
 * repeat the price, and none under the smallest coin.
 */
export function fiatPriceLine(
  priceUsd: number | null,
  rate: UsdRate | null,
  currency: FiatCurrency,
  language: UiLanguage,
): string | null {
  if (currency === 'usd' || priceUsd === null || !rate) return null
  const value = priceUsd * rate.perUsd
  return value >= fiatMinimum(currency) ? approxFiat(value, currency, language) : null
}
