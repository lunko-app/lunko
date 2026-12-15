/** What the swap screen is opened with: the asset, the side and the amount, as its address carries them. */
export type SwapOpenParams = {
  amount?: string
  kind?: string
  mint?: string
  side?: string
  symbol?: string
  targetAmount?: string
}

/**
 * The swap screen reads the asset and the amount from its address once and keeps what the person picks and
 * types after that. The screen can stay in the wallet stack after Back, and a new open with other values
 * reaches the same screen: its key starts it again from the new address, so the review shows the asset and
 * the amount that were just asked for, never the last ones.
 */
export function swapScreenKey(params: SwapOpenParams): string {
  return [params.side, params.kind, params.mint, params.symbol, params.amount, params.targetAmount]
    .map((value) => value ?? '')
    .join('|')
}
