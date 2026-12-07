import { address, type Address } from '@solana/kit'
import { useQuery } from '@tanstack/react-query'

import { useAppCluster } from '@/features/cluster/data-access/cluster-provider'
import type { SolanaClient } from '@/features/cluster/data-access/create-solana-client'
import { getEdge, numberOf, objectOf, textOf } from '@/features/market/data-access/market-edge'
import { SOL_MINT, USDC_MINT, USDT_MINT } from '@/features/swap/util/swap-sides'

// What the swap screen needs about a token — its name, picture and decimals — and how much of it the
// connected wallet holds. Token facts come from Lunko Edge by mint; balances from the network.

export { SOL_MINT, USDC_MINT, USDT_MINT }

/** SOL is kept for network fees and new token accounts when "All" fills the amount. */
export const SOL_RESERVE = 10_000_000n

export interface SwapToken {
  mint: string
  symbol: string
  name: string
  image: string | null
  decimals: number
}

const KNOWN: Record<string, SwapToken> = {
  [SOL_MINT]: { decimals: 9, image: null, mint: SOL_MINT, name: 'Solana', symbol: 'SOL' },
  [USDC_MINT]: { decimals: 6, image: null, mint: USDC_MINT, name: 'USD Coin', symbol: 'USDC' },
  [USDT_MINT]: { decimals: 6, image: null, mint: USDT_MINT, name: 'Tether', symbol: 'USDT' },
}

/** Majors with no risk signals to read: the swap screen shows signals for other tokens only. */
export function isMajor(mint: string): boolean {
  return mint in KNOWN
}

/** Some token lists write a ticker as a word ("Bonk"); markets show it in capitals, as here. */
function tickerOf(symbol: string): string {
  return /^[A-Z][a-z]+$/.test(symbol) ? symbol.toUpperCase() : symbol
}

export function useSwapToken(mint: string) {
  const known = KNOWN[mint]
  return useQuery({
    placeholderData: known,
    queryFn: async ({ signal }): Promise<SwapToken | null> => {
      const answer = await getEdge(`/market/token/solana/${encodeURIComponent(mint)}`, signal)
      const attributes = objectOf(objectOf(objectOf(answer.data).data).attributes)
      const decimals = numberOf(attributes.decimals) ?? known?.decimals ?? null
      if (decimals === null) return known ?? null
      const symbol = textOf(attributes.symbol)
      return {
        decimals,
        image: textOf(attributes.image_url) ?? known?.image ?? null,
        mint,
        name: known?.name ?? textOf(attributes.name) ?? symbol ?? mint.slice(0, 4),
        symbol: known?.symbol ?? (symbol ? tickerOf(symbol) : mint.slice(0, 4)),
      }
    },
    queryKey: ['swap-token', mint],
    staleTime: 60 * 60_000,
  })
}

/** The wallet's balance of a token in its smallest units: lamports for SOL. */
export async function readTokenBalance(client: SolanaClient, owner: Address, mint: string): Promise<bigint> {
  if (mint === SOL_MINT) {
    const { value } = await client.rpc.getBalance(owner, { commitment: 'confirmed' }).send()
    return BigInt(value)
  }
  const { value } = await client.rpc
    .getTokenAccountsByOwner(owner, { mint: address(mint) }, { commitment: 'confirmed', encoding: 'jsonParsed' })
    .send()
  return value.reduce((total, item) => total + BigInt(item.account.data.parsed.info.tokenAmount.amount), 0n)
}

export function useSwapBalance(owner: Address | undefined, mint: string) {
  const { client, cluster } = useAppCluster()
  return useQuery({
    enabled: owner !== undefined,
    queryFn: () => readTokenBalance(client, address(owner as string), mint),
    queryKey: ['swap-balance', cluster.id, owner, mint],
  })
}
