import { useQuery } from '@tanstack/react-query'

import {
  arrayOf,
  getEdge,
  numberOf,
  objectOf,
  olderAsOf,
  textOf,
  type Attribution,
  type EdgeAnswer,
} from '@/features/market/data-access/market-edge'

export type { Attribution } from '@/features/market/data-access/market-edge'

// Data for a Living Card, read through Lunko Edge (the provider key lives only there). Market
// data is always mainnet (H-04) and the asset is named by its contract address, never a ticker.

export interface TokenPool {
  /** Used only to ask for the pool's locked liquidity; never shown on a screen (B-09). */
  address: string | null
  name: string
  dex: string | null
  liquidityUsd: number | null
  volume24hUsd: number | null
  buys24h: number | null
  sells24h: number | null
  createdAt: string | null
}

export interface TokenCardData {
  mint: string
  name: string
  symbol: string
  priceUsd: number | null
  change24hPercent: number | null
  marketCapUsd: number | null
  /** The token's own reserve across all its pools. */
  liquidityUsd: number | null
  volume24hUsd: number | null
  holders: {
    count: number | null
    top10: number | null
    top11to20: number | null
    top21to40: number | null
    rest: number | null
  }
  mintAuthority: 'renounced' | 'active' | null
  freezeAuthority: 'renounced' | 'active' | null
  gtScore: number | null
  /** The provider's honeypot check; its "unknown" stays null, like missing data. */
  honeypot: 'yes' | 'no' | null
  /** The developer's holding as a percentage of the total supply. */
  developerSharePercent: number | null
  /** The token's largest pools, largest first. */
  pools: TokenPool[]
  /** When Edge fetched the older of the two parts from the provider (ISO 8601). */
  asOf: string
  attribution: Attribution[]
}

function authorityOf(value: unknown): 'renounced' | 'active' | null {
  if (value === 'no') return 'renounced'
  if (typeof value === 'string' && value.length > 0) return 'active'
  return null
}

function honeypotOf(value: unknown): 'yes' | 'no' | null {
  if (value === 'yes' || value === true) return 'yes'
  if (value === 'no' || value === false) return 'no'
  return null
}

export function toTokenCard(mint: string, token: EdgeAnswer, info: EdgeAnswer): TokenCardData {
  const tokenAttributes = objectOf(objectOf(objectOf(token.data).data).attributes)
  const infoAttributes = objectOf(objectOf(objectOf(info.data).data).attributes)
  const included = arrayOf(objectOf(token.data).included).map(objectOf)
  const pools = included
    .filter((item) => item.type === 'pool')
    .map((item): TokenPool => {
      const attributes = objectOf(item.attributes)
      const day = objectOf(objectOf(attributes.transactions).h24)
      return {
        address: textOf(attributes.address),
        buys24h: numberOf(day.buys),
        createdAt: textOf(attributes.pool_created_at),
        dex: textOf(objectOf(objectOf(objectOf(item.relationships).dex).data).id),
        liquidityUsd: numberOf(attributes.reserve_in_usd),
        name: textOf(attributes.name) ?? 'Pool',
        sells24h: numberOf(day.sells),
        volume24hUsd: numberOf(objectOf(attributes.volume_usd).h24),
      }
    })
    .sort((a, b) => (b.liquidityUsd ?? 0) - (a.liquidityUsd ?? 0))
  const holders = objectOf(infoAttributes.holders)
  const distribution = objectOf(holders.distribution_percentage)
  const firstPool = included.find((item) => item.type === 'pool')

  return {
    asOf: olderAsOf(token.asOf, info.asOf),
    attribution: token.attribution,
    change24hPercent: numberOf(objectOf(objectOf(firstPool?.attributes).price_change_percentage).h24),
    developerSharePercent: numberOf(infoAttributes.developer_holding_percentage),
    freezeAuthority: authorityOf(infoAttributes.freeze_authority),
    gtScore: numberOf(infoAttributes.gt_score),
    holders: {
      count: numberOf(holders.count),
      rest: numberOf(distribution.rest),
      top10: numberOf(distribution.top_10),
      top11to20: numberOf(distribution['11_20']),
      top21to40: numberOf(distribution['21_40']),
    },
    honeypot: honeypotOf(infoAttributes.is_honeypot),
    liquidityUsd: numberOf(tokenAttributes.total_reserve_in_usd),
    marketCapUsd: numberOf(tokenAttributes.market_cap_usd) ?? numberOf(tokenAttributes.fdv_usd),
    mint,
    mintAuthority: authorityOf(infoAttributes.mint_authority),
    name: textOf(tokenAttributes.name) ?? 'Unknown token',
    pools,
    priceUsd: numberOf(tokenAttributes.price_usd),
    symbol: textOf(tokenAttributes.symbol) ?? '',
    volume24hUsd: numberOf(objectOf(tokenAttributes.volume_usd).h24),
  }
}

export async function fetchTokenCard(mint: string): Promise<TokenCardData> {
  const [token, info] = await Promise.all([
    getEdge(`/market/token/solana/${mint}`),
    getEdge(`/market/token/solana/${mint}/info`),
  ])
  return toTokenCard(mint, token, info)
}

/** Every reader fetches fresh data; Edge caches it for minutes, well inside the provider's limit. */
export function useTokenCard(mint: string, enabled = true) {
  return useQuery({
    enabled,
    queryFn: () => fetchTokenCard(mint),
    queryKey: ['token-card', mint],
    staleTime: 60_000,
  })
}
