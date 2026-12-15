import type { Attribution } from '@/features/market/data-access/market-edge'
import type { UsdRate } from '@/features/market/data-access/use-usd-rate'
import { noData } from '@/features/market/util/format'
import { formatCompact, formatPrice } from '@/features/market/util/format-price'
import { approxFiat, FIAT_SYMBOL, type FiatCurrency } from '@/i18n/currency'
import { numberMarks } from '@/i18n/format'
import type { UiLanguage } from '@/i18n/languages'

// Currency-aware price and compact pool/volume formatting for Living Cards and composer hints.
// In USD, exact provider dollar figures are shown
// without `≈`. In any other currency picked in Menu, estimates carry `≈`, merge CoinGecko's
// rate attribution, and use the older `asOf` timestamp.

const NBSP = '\u00A0'

function olderTime(a: string, b: string): string {
  return Date.parse(a) <= Date.parse(b) ? a : b
}

function compactMoneyPattern(language: UiLanguage): string {
  if (language === 'en') return '{s}{n}'
  if (language === 'uk') return `{n}${NBSP}{s}`
  return numberMarks(language).money
}

function placeCurrencySymbol(compactNumber: string, currency: FiatCurrency, language: UiLanguage): string {
  const symbol = FIAT_SYMBOL[currency]
  let pattern = compactMoneyPattern(language)
  if (/\p{L}$/u.test(symbol)) pattern = pattern.replace('{s}{n}', `{s}${NBSP}{n}`)
  if (/^\p{L}/u.test(symbol)) pattern = pattern.replace('{n}{s}', `{n}${NBSP}{s}`)
  return pattern.replace('{s}', () => symbol).replace('{n}', () => compactNumber)
}

/**
 * Formats a token's unit price in the person's chosen currency (`FIAT_SYMBOL[currency]`). A dollar price keeps the
 * market's digits ("0.00841") and puts the sign where the reader's language puts it, as every estimate does, so a
 * price and an estimate side by side read alike ("0,00841 $" and "≈ 5,52 $").
 */
export function formatCardPrice(
  priceUsd: number | null,
  currency: FiatCurrency,
  rate: UsdRate | null,
  language: UiLanguage,
): string {
  if (priceUsd === null || !Number.isFinite(priceUsd) || priceUsd < 0) return noData(language)
  if (currency === 'usd' || !rate) return placeCurrencySymbol(formatPrice(priceUsd, language).slice(1), 'usd', language)
  return approxFiat(priceUsd * rate.perUsd, currency, language)
}

/** Formats a large USD figure (pool liquidity, 24h volume, market cap) in the person's currency. */
export function formatCardCompact(
  usd: number | null,
  currency: FiatCurrency,
  rate: UsdRate | null,
  language: UiLanguage,
): string {
  if (usd === null || !Number.isFinite(usd) || usd < 0) return noData(language)
  // Dollars sit where the language puts its money sign, as in the price and the estimate on the same card.
  if (currency === 'usd' || !rate) return placeCurrencySymbol(formatCompact(usd, language, false), 'usd', language)
  const local = usd * rate.perUsd
  if (Math.abs(local) < 1_000) return approxFiat(local, currency, language)
  const compactNumber = formatCompact(local, language, false)
  return `≈ ${placeCurrencySymbol(compactNumber, currency, language)}`
}

/** Merges the card's and the exchange rate's attributions and takes the older `asOf` timestamp. */
export function cardMoneyMeta(
  source: { asOf: string; attribution: Attribution[] },
  currency: FiatCurrency,
  rate: UsdRate | null,
): { asOf: string; attribution: Attribution[] } {
  if (currency === 'usd' || !rate) {
    return { asOf: source.asOf, attribution: source.attribution }
  }
  const attribution = [...source.attribution, ...rate.attribution].filter(
    (line, index, all) => all.findIndex((other) => other.url === line.url) === index,
  )
  const asOf = rate.asOf ? olderTime(source.asOf, rate.asOf) : source.asOf
  return { asOf, attribution }
}
