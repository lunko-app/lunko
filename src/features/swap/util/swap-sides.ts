// The two sides a swap starts with when it opens from an asset page.

export const SOL_MINT = 'So11111111111111111111111111111111111111112'
export const USDC_MINT = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v'
export const USDT_MINT = 'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB'

export type SwapSide = 'buy' | 'sell' | 'swap'

/** What is paid and what is got: a token trades against SOL; SOL itself and stocks against USDC. */
export function startingMints(side: SwapSide, mint: string | undefined, kind: string | undefined): [string, string] {
  if (!mint || side === 'swap') return [SOL_MINT, USDC_MINT]
  const base = kind === 'stock' || mint === SOL_MINT ? USDC_MINT : SOL_MINT
  return side === 'buy' ? [base, mint] : [mint, base]
}
