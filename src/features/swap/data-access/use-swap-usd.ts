import { useQuery } from '@tanstack/react-query'

import {
  type Attribution,
  type EdgeAnswer,
  getEdge,
  numberOf,
  objectOf,
} from '@/features/market/data-access/market-edge'

// The dollar price of a Solana token for the "≈ $" lines of the swap screen (T-219), from Lunko Edge
// by mint: the same answer the token's facts come from, read more often. An estimate the person
// looks at, never a figure the swap uses; no price means no dollar line.

export interface SwapUsdPrice {
  priceUsd: number
  asOf: string
  attribution: Attribution[]
}

export function swapUsdPriceFrom(answer: EdgeAnswer): SwapUsdPrice | null {
  const attributes = objectOf(objectOf(objectOf(answer.data).data).attributes)
  const priceUsd = numberOf(attributes.price_usd)
  if (priceUsd === null || !Number.isFinite(priceUsd) || priceUsd <= 0) return null
  return { asOf: answer.asOf, attribution: answer.attribution ?? [], priceUsd }
}

export function useSwapUsdPrice(mint: string, enabled = true) {
  return useQuery({
    enabled,
    queryFn: ({ signal }) => getEdge(`/market/token/solana/${encodeURIComponent(mint)}`, signal),
    queryKey: ['swap-usd', mint],
    refetchInterval: 60_000,
    select: swapUsdPriceFrom,
    staleTime: 60_000,
  })
}
