import type { PayUiFact } from '@/features/pay/ui/pay-ui-parts'
import type { SwapCopy } from '@/features/swap/swap-copy'

/**
 * The facts under the swap cards before the wallet, in two parts. `shown` stays on the screen: what the swap
 * costs, the network fee and the fee for a new token account when the simulation found one. `details` waits
 * behind "Details": the least you get, the slippage limit and the price impact the order carries (for every
 * asset, stocks and large coins too) and the network with the route under its info. The amount given and the
 * amount got stand large in the cards, so neither part repeats them. Figures come in as words, already
 * formatted; a limit the order did not carry is left out, never shown as zero.
 */
export function swapFacts({
  atLeast,
  copy,
  fee,
  impact,
  newAccountFee,
  route,
  slippage,
}: {
  atLeast: string
  copy: SwapCopy
  fee: string
  impact: string | null
  newAccountFee: string | null
  route: string
  slippage: string | null
}): { details: PayUiFact[]; shown: PayUiFact[] } {
  const shown: PayUiFact[] = [{ label: copy.factFee, value: fee }]
  if (newAccountFee !== null) {
    // The info names the same figure as the row: the network's, never one written into the copy.
    shown.push({
      info: { body: copy.newAccountInfo(newAccountFee), title: copy.factNewAccount },
      label: copy.factNewAccount,
      value: newAccountFee,
    })
  }
  const details: PayUiFact[] = [{ label: copy.factAtLeast, value: atLeast }]
  if (slippage !== null) {
    details.push({
      info: { body: copy.slippageInfo, title: copy.factSlippage },
      label: copy.factSlippage,
      value: slippage,
    })
  }
  if (impact !== null) {
    details.push({ info: { body: copy.impactInfo, title: copy.factImpact }, label: copy.factImpact, value: impact })
  }
  details.push({
    info: { body: `${copy.factRoute}: ${route}`, title: copy.factNetwork },
    label: copy.factNetwork,
    value: 'Solana',
  })
  return { details, shown }
}

/** A price impact, as the order carries it (a fraction: 0.01 is 1 %), that opens the details by itself. */
export const IMPACT_OPENS_DETAILS = 0.01
/** A slippage limit above this, in basis points, opens the details by itself. */
export const SLIPPAGE_OPENS_DETAILS = 200

/**
 * Whether the details stand open without a tap: only when this order's own figures deserve a look, a trade
 * that moves the price itself or a wide slippage limit. Everyday swaps keep them folded.
 */
export function detailsWanted(order: { priceImpactPct: number | null; slippageBps: number | null }): boolean {
  return (order.priceImpactPct ?? 0) >= IMPACT_OPENS_DETAILS || (order.slippageBps ?? 0) > SLIPPAGE_OPENS_DETAILS
}
