import { cleanAmountInput, formatUnits, toUnits } from '@/features/swap/util/swap-amount'
import { USDC_MINT, USDT_MINT } from '@/features/swap/util/swap-sides'
import { type FiatCurrency, fiatDigits, fiatMinimum } from '@/i18n/currency'
import { decimalMark } from '@/i18n/format'
import type { UiLanguage } from '@/i18n/language'

// Shares of the balance and direct fiat-currency input under the pay amount (T-219, P-15 (9), C-137, C-139):
// a quarter, a half, three quarters or all of what can be spent, plus one-tap entry in the person's
// currency (USD / UAH / EUR). Shares and fiat conversions are taken in the token's smallest units, cut and
// never rounded up, so a share is never more than the person holds.

export const SHARES = [25, 50, 75, 100] as const
export type SwapShare = (typeof SHARES)[number]

/** The share of the spendable balance in smallest units; null when nothing can be spent. */
export function shareUnits(spendable: bigint | null, share: SwapShare): bigint | null {
  if (spendable === null || spendable <= 0n) return null
  const units = (spendable * BigInt(share)) / 100n
  return units > 0n ? units : null
}

/** Dollar stablecoins: a dollar figure beside them would only repeat the amount. */
export function isDollarStable(mint: string): boolean {
  return mint === USDC_MINT || mint === USDT_MINT
}

/** Decimal places allowed when typing an amount directly in the person's currency. */
export function fiatInputDecimals(currency: FiatCurrency): number {
  return fiatMinimum(currency) >= 1 ? 0 : 2
}

/** The amount in US dollars at the given price; null without a price or an amount, never a guess. */
export function usdValue(units: bigint | null, decimals: number, priceUsd: number | null): number | null {
  if (units === null || units <= 0n || priceUsd === null || !Number.isFinite(priceUsd) || priceUsd <= 0) return null
  const base = 10n ** BigInt(decimals)
  // Whole and fraction apart, so a big balance with many decimals keeps its precision.
  const whole = Number(units / base)
  const fraction = Number(units % base) / Number(base)
  const value = (whole + fraction) * priceUsd
  return Number.isFinite(value) ? value : null
}

/**
 * Converts a typed fiat amount (in the person's currency, where 1 USD = `perUsd` units) into the
 * token's smallest units at `priceUsd`, cut toward zero and never rounded up.
 */
export function fiatToTokenUnits(
  fiatText: string,
  tokenDecimals: number,
  priceUsd: number | null,
  perUsd: number | null,
): bigint | null {
  const fiatMicros = toUnits(fiatText, 6)
  if (
    fiatMicros === null ||
    priceUsd === null ||
    !Number.isFinite(priceUsd) ||
    priceUsd <= 0 ||
    perUsd === null ||
    !Number.isFinite(perUsd) ||
    perUsd <= 0
  ) {
    return null
  }
  const localPrice = priceUsd * perUsd
  if (!Number.isFinite(localPrice) || localPrice <= 0) return null
  const [mantissaPart = '0', expPart = '0'] = localPrice.toExponential(11).split('e')
  const mantissa = BigInt(mantissaPart.replace('.', ''))
  if (mantissa <= 0n) return null
  const exp = Number.parseInt(expPart, 10) - 11
  const shift = tokenDecimals - 6 - exp
  const units =
    shift >= 0 ? (fiatMicros * 10n ** BigInt(shift)) / mantissa : fiatMicros / (mantissa * 10n ** BigInt(-shift))
  return units > 0n ? units : null
}

/** Formats token smallest units as an editable fiat input string in the person's currency and language mark. */
export function unitsToFiatInput(
  units: bigint | null,
  tokenDecimals: number,
  priceUsd: number | null,
  perUsd: number | null,
  currency: FiatCurrency,
  lang: UiLanguage,
): string {
  if (perUsd === null || !Number.isFinite(perUsd) || perUsd <= 0) return ''
  const usd = usdValue(units, tokenDecimals, priceUsd)
  if (usd === null || usd <= 0) return ''
  const local = usd * perUsd
  if (!Number.isFinite(local) || local <= 0) return ''
  return fiatDigits(local, currency).replace('.', decimalMark(lang))
}

/**
 * Estimates the `You pay` input string needed to buy `targetAmount` of `toMint` (`T-149`, e.g. `buy 0.1 SOL`
 * or `buy 0.05 NVDAx`), formatted cleanly for the active UI language so the live quote simulates and shows
 * the exact received amount and every fee before signing.
 */
export function targetToPayInput(params: {
  readonly targetAmount: string
  readonly toDecimals: number
  readonly toUsd: number | null
  readonly fromDecimals: number
  readonly fromUsd: number | null
  readonly fromMint: string
  readonly lang: UiLanguage
}): string | null {
  const targetUnits = toUnits(params.targetAmount, params.toDecimals)
  const usd = usdValue(targetUnits, params.toDecimals, params.toUsd)
  if (usd === null || usd <= 0) return null

  if (isDollarStable(params.fromMint)) {
    const rounded =
      usd >= 0.05 ? (Math.round(usd * 100) / 100).toFixed(2) : usd.toFixed(Math.min(params.fromDecimals, 4))
    const trimmed = rounded.replace(/\.?0+$/, '')
    const cleaned = cleanAmountInput(trimmed || '0.01', params.fromDecimals, params.lang)
    return toUnits(cleaned, params.fromDecimals) ? cleaned : null
  }

  const fromUnits = fiatToTokenUnits(usd.toFixed(6), params.fromDecimals, params.fromUsd, 1)
  if (fromUnits === null || fromUnits <= 0n) return null
  const words = formatUnits(fromUnits, params.fromDecimals, 'en', 4).replace(/,/g, '')
  const cleaned = cleanAmountInput(words, params.fromDecimals, params.lang)
  return toUnits(cleaned, params.fromDecimals) ? cleaned : null
}
