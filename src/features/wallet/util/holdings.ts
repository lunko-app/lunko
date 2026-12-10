import { formatTokenAmount } from '@/features/pay/pay-copy'
import { fromBaseUnits } from '@/features/pay/util/pay-request'
import type { HoldingPrice, TokenEstimate } from '@/features/wallet/data-access/use-token-estimate'
import type { TokenHolding } from '@/features/wallet/util/wallet-tokens'
import type { UiLanguage } from '@/i18n/language'

// How "My money" lists the tokens beside SOL: amounts cut like the SOL balance, the largest first,
// and only tokens Edge prices; the rest are a count, never a name.

const SHOWN_DECIMALS = 4

/** A token amount as people read it: at most four decimals, cut and never rounded up. */
export function shownAmount(units: bigint, decimals: number, lang: UiLanguage): string {
  const [whole = '0', fraction = ''] = fromBaseUnits(units, decimals).split('.')
  const cut = fraction.slice(0, SHOWN_DECIMALS).replace(/0+$/, '')
  if (whole === '0' && cut === '' && units > 0n) return `< ${formatTokenAmount('0.0001', lang)}`
  return formatTokenAmount(cut ? `${whole}.${cut}` : whole, lang)
}

export interface ListedHolding {
  estimate: TokenEstimate | null
  holding: TokenHolding
}

/**
 * The holdings Edge prices, the largest estimate first (one still waiting for the dollar's rate
 * last), and how many it does not price: those are counted, never named.
 */
export function listedHoldings(
  holdings: readonly TokenHolding[],
  prices: readonly HoldingPrice[],
): { listed: ListedHolding[]; unpriced: number } {
  const listed: ListedHolding[] = []
  let unpriced = 0
  holdings.forEach((holding, index) => {
    const price = prices[index]
    if (price?.kind === 'priced') listed.push({ estimate: price.estimate, holding })
    if (price?.kind === 'none') unpriced += 1
  })
  listed.sort((a, b) => (b.estimate?.value ?? -1) - (a.estimate?.value ?? -1))
  return { listed, unpriced }
}

/** The estimates behind "as of" and the sources: the listed tokens only. */
export function estimatesOf(prices: readonly HoldingPrice[]): (TokenEstimate | null)[] {
  return prices.map((price) => (price.kind === 'priced' ? price.estimate : null))
}
