import type { PayUiFact } from '@/features/pay/ui/pay-ui-parts'
import type { SwapCopy } from '@/features/swap/swap-copy'

/**
 * The facts under the swap cards before the wallet (M-07). The amount given and the amount got stand
 * large in the cards, so the facts say only the rest, once: the least you get, the network fee, the fee
 * for a new token account when the simulation found one, and the network with the route under its
 * info (CLAIMS section 8). Figures come in as words, already formatted.
 */
export function swapFacts({
  atLeast,
  copy,
  fee,
  newAccountFee,
  route,
}: {
  atLeast: string
  copy: SwapCopy
  fee: string
  newAccountFee: string | null
  route: string
}): PayUiFact[] {
  const rows: PayUiFact[] = [
    { label: copy.factAtLeast, value: atLeast },
    { label: copy.factFee, value: fee },
  ]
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
