import type { PayUiFact } from '@/features/pay/ui/pay-ui-parts'
import type { SwapCopy } from '@/features/swap/swap-copy'

/**
 * The facts under the swap cards before the wallet. The amount given and the amount got stand
 * large in the cards, so the facts say only the rest, once: the least you get, the slippage limit and the
 * price impact the order carries (for every asset, stocks and large coins too), the network fee, the fee for a
 * new token account when the simulation found one, and the network with the route under its info. Figures
 * come in as words, already formatted; a limit the order did not carry is left out, never shown as zero.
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
}): PayUiFact[] {
  const rows: PayUiFact[] = [{ label: copy.factAtLeast, value: atLeast }]
  if (slippage !== null) {
    rows.push({
      info: { body: copy.slippageInfo, title: copy.factSlippage },
      label: copy.factSlippage,
      value: slippage,
    })
  }
  if (impact !== null) {
    rows.push({ info: { body: copy.impactInfo, title: copy.factImpact }, label: copy.factImpact, value: impact })
  }
  rows.push({ label: copy.factFee, value: fee })
  if (newAccountFee !== null) {
    // The info names the same figure as the row: the network's, never one written into the copy.
    rows.push({
      info: { body: copy.newAccountInfo(newAccountFee), title: copy.factNewAccount },
      label: copy.factNewAccount,
      value: newAccountFee,
    })
  }
  rows.push({
    info: { body: `${copy.factRoute}: ${route}`, title: copy.factNetwork },
    label: copy.factNetwork,
    value: 'Solana',
  })
  return rows
}
