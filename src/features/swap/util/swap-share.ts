import { USDC_MINT, USDT_MINT } from '@/features/swap/util/swap-sides'

// Shares of the balance under the pay amount (T-219): a quarter, a half, three quarters or all of
// what can be spent. Shares are taken in the token's smallest units, cut and never rounded up, so a
// share is never more than the person holds. "All" is the spendable balance itself: for SOL that
// already leaves the reserve for network fees.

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
