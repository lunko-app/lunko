import { useQuery } from '@tanstack/react-query'

import {
  type Attribution,
  type EdgeAnswer,
  getEdge,
  numberOf,
  objectOf,
  textOf,
} from '@/features/market/data-access/market-edge'
import type { TokenCardData, TokenPool } from '@/features/market/data-access/token-card'

// Recent buy/sell pressure on the token's primary pool (T-223, C-143), read through Lunko Edge
// `GET /market/pools/solana/:address/trades?token=:mint`. Trader wallet addresses and tx hashes
// never leave Edge (B-09, P-05). If Edge is on an older deployment without `/trades`, the card
// degrades cleanly to the primary pool's 24h buy/sell transaction counts.

export const HEAVY_SELL_SHARE_PERCENT = 65

export interface PoolTradesData {
  pool: string
  token: string
  tradeCount: number
  buys: number
  sells: number
  /** USD volume bought in the sampled trades; null when using 24h transaction-count fallback. */
  buyVolumeUsd: number | null
  /** USD volume sold in the sampled trades; null when using 24h transaction-count fallback. */
  sellVolumeUsd: number | null
  buySharePercent: number
  sellSharePercent: number
  /** True when shares come from USD trade volume on `/trades`; false for 24h count fallback. */
  volumeBased: boolean
  asOf: string
  attribution: Attribution[]
}

export function toPoolTrades(answer: EdgeAnswer): PoolTradesData | null {
  const data = objectOf(answer.data)
  const pool = textOf(data.pool)
  const token = textOf(data.token)
  const tradeCount = numberOf(data.tradeCount)
  const buys = numberOf(data.buys)
  const sells = numberOf(data.sells)
  const buySharePercent = numberOf(data.buySharePercent)
  const sellSharePercent = numberOf(data.sellSharePercent)
  if (
    pool === null ||
    token === null ||
    tradeCount === null ||
    tradeCount <= 0 ||
    buys === null ||
    sells === null ||
    buySharePercent === null ||
    sellSharePercent === null
  ) {
    return null
  }
  return {
    asOf: answer.asOf,
    attribution: answer.attribution ?? [],
    buySharePercent: Math.max(0, Math.min(100, Math.round(buySharePercent))),
    buyVolumeUsd: numberOf(data.buyVolumeUsd),
    buys: Math.max(0, Math.round(buys)),
    pool,
    sellSharePercent: Math.max(0, Math.min(100, Math.round(sellSharePercent))),
    sellVolumeUsd: numberOf(data.sellVolumeUsd),
    sells: Math.max(0, Math.round(sells)),
    token,
    tradeCount: Math.max(0, Math.round(tradeCount)),
    volumeBased: true,
  }
}

/** Graceful count-based fallback from the largest pool's 24h buys/sells when `/trades` is absent. */
export function fallbackPoolTrades(
  pool: TokenPool | undefined,
  mint: string,
  asOf: string,
  attribution: Attribution[],
): PoolTradesData | null {
  if (!pool || !pool.address) return null
  const buys = pool.buys24h
  const sells = pool.sells24h
  if (buys === null || sells === null || buys < 0 || sells < 0) return null
  const total = Math.round(buys + sells)
  if (total <= 0) return null
  const buySharePercent = Math.round((buys / total) * 100)
  return {
    asOf,
    attribution,
    buySharePercent,
    buyVolumeUsd: null,
    buys: Math.round(buys),
    pool: pool.address,
    sellSharePercent: 100 - buySharePercent,
    sellVolumeUsd: null,
    sells: Math.round(sells),
    token: mint,
    tradeCount: total,
    volumeBased: false,
  }
}

export function isHeavySellPressure(trades: PoolTradesData | null): boolean {
  return trades !== null && trades.tradeCount >= 3 && trades.sellSharePercent >= HEAVY_SELL_SHARE_PERCENT
}

export function usePoolTrades(card: TokenCardData) {
  const primary = card.pools.find((pool) => pool.address !== null)
  const poolAddress = primary?.address ?? null
  return useQuery({
    enabled: poolAddress !== null,
    queryFn: async ({ signal }): Promise<PoolTradesData | null> => {
      if (!poolAddress) return null
      try {
        const answer = await getEdge(
          `/market/pools/solana/${poolAddress}/trades?token=${encodeURIComponent(card.mint)}`,
          signal,
        )
        return toPoolTrades(answer) ?? fallbackPoolTrades(primary, card.mint, card.asOf, card.attribution)
      } catch {
        return fallbackPoolTrades(primary, card.mint, card.asOf, card.attribution)
      }
    },
    queryKey: ['pool-trades', poolAddress, card.mint],
    retry: false,
    staleTime: 60_000,
  })
}
