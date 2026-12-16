import { useQuery } from '@tanstack/react-query'
import { useCallback } from 'react'

import { tokenAnswerQuery } from '@/features/market/data-access/coin-prices'
import type { EdgeAnswer } from '@/features/market/data-access/market-edge'
import { mintOf } from '@/features/pay/util/pay-assets'
import { SOL_MINT, swapTokenFrom, USDC_MINT, USDT_MINT } from '@/features/swap/data-access/use-swap-token'
import { isListable } from '@/features/wallet/data-access/use-token-estimate'

// Activity names a token beside SOL and the payment currencies the way "My money" does: by the same
// answer from Lunko Edge, asked by mint, and only when Edge prices the token and its name is no bait.
// A token that takes the name of one LUNKO knows by its address — a "USDC" that is not USDC — is
// never named: anyone can send one, and "+5 USDC" would read like a payment.

/** Symbols LUNKO knows by address; a token with one of them and another mint is an impostor. */
const NAMED_BY_ADDRESS: Readonly<Record<string, string | undefined>> = {
  SKR: mintOf('mainnet-beta', 'SKR') ?? undefined,
  SOL: SOL_MINT,
  USDC: USDC_MINT,
  USDT: USDT_MINT,
  WSOL: SOL_MINT,
}

/** The symbol Activity may show for this token: null when it is unpriced, bait or an impostor. */
export function activitySymbolFrom(answer: EdgeAnswer, mint: string): string | null {
  if (!isListable(answer)) return null
  const token = swapTokenFrom(answer, mint)
  // Without a symbol the swap screen falls back to the address's first letters: that is no name.
  if (!token || token.symbol === mint.slice(0, 4)) return null
  const known = NAMED_BY_ADDRESS[token.symbol.toUpperCase().replace(/[^A-Z0-9]/g, '')]
  if (known !== undefined && known !== mint) return null
  return token.symbol
}

/**
 * The symbol of a token Activity cannot name by its own list. `undefined` while Edge is asked; null
 * when it is not to be named (or `enabled` is off: another network, or a token named already).
 */
export function useActivitySymbol(mint: string | null, enabled: boolean): string | null | undefined {
  const asked = enabled && mint !== null
  const select = useCallback((answer: EdgeAnswer) => activitySymbolFrom(answer, mint ?? ''), [mint])
  // The same request as the token's price on "My money" and in a swap: usually answered from the cache.
  const query = useQuery({ ...tokenAnswerQuery(mint ?? ''), enabled: asked, select, staleTime: 60 * 60_000 })
  if (!asked || query.isError) return null
  return query.data
}
