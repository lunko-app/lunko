import { useQuery } from '@tanstack/react-query'

import { EDGE_URL } from '@/core/config'

// Data for a Living Card, read through Lunko Edge (the provider key lives only there). Market
// data is always mainnet (H-04) and the asset is named by its contract address, never a ticker.

export interface Attribution {
  text: string
  url: string
}

export interface TokenPool {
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
  honeypot: 'yes' | 'no' | null
  pools: TokenPool[]
  /** When Edge fetched the older of the two parts from the provider (ISO 8601). */
  asOf: string
  attribution: Attribution[]
}

interface EdgeAnswer {
  data: unknown
  asOf: string
  attribution: Attribution[]
}

type Json = Record<string, unknown>

const objectOf = (value: unknown): Json => (value && typeof value === 'object' ? (value as Json) : {})

/** A number from the provider's strings or numbers; missing data stays null, never zero. */
function numberOf(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null
  const parsed = typeof value === 'number' ? value : Number(value)
  return Number.isFinite(parsed) ? parsed : null
}

function authorityOf(value: unknown): 'renounced' | 'active' | null {
  if (value === 'no') return 'renounced'
  if (typeof value === 'string' && value.length > 0) return 'active'
  return null
}

async function getEdge(path: string): Promise<EdgeAnswer> {
  const response = await fetch(`${EDGE_URL}${path}`, { headers: { accept: 'application/json' } })
  if (!response.ok) throw new Error(`Lunko Edge answered ${response.status} for market data`)
  return (await response.json()) as EdgeAnswer
}

export function toTokenCard(mint: string, token: EdgeAnswer, info: EdgeAnswer): TokenCardData {
  const tokenAttributes = objectOf(objectOf(objectOf(token.data).data).attributes)
  const infoAttributes = objectOf(objectOf(objectOf(info.data).data).attributes)
  const included = Array.isArray(objectOf(token.data).included) ? (objectOf(token.data).included as unknown[]) : []
  const pools = included
    .map(objectOf)
    .filter((item) => item.type === 'pool')
    .map((item): TokenPool => {
      const attributes = objectOf(item.attributes)
      const day = objectOf(objectOf(attributes.transactions).h24)
      return {
        buys24h: numberOf(day.buys),
        createdAt: typeof attributes.pool_created_at === 'string' ? attributes.pool_created_at : null,
        dex:
          typeof objectOf(objectOf(objectOf(item.relationships).dex).data).id === 'string'
            ? (objectOf(objectOf(objectOf(item.relationships).dex).data).id as string)
            : null,
        liquidityUsd: numberOf(attributes.reserve_in_usd),
        name: typeof attributes.name === 'string' ? attributes.name : 'Pool',
        sells24h: numberOf(day.sells),
        volume24hUsd: numberOf(objectOf(attributes.volume_usd).h24),
      }
    })
    .sort((a, b) => (b.liquidityUsd ?? 0) - (a.liquidityUsd ?? 0))
  const holders = objectOf(infoAttributes.holders)
  const distribution = objectOf(holders.distribution_percentage)
  const firstPool = included.map(objectOf).find((item) => item.type === 'pool')
  const honeypot = infoAttributes.is_honeypot

  return {
    asOf: Date.parse(token.asOf) <= Date.parse(info.asOf) ? token.asOf : info.asOf,
    attribution: token.attribution,
    change24hPercent: numberOf(objectOf(objectOf(firstPool?.attributes).price_change_percentage).h24),
    freezeAuthority: authorityOf(infoAttributes.freeze_authority),
    gtScore: numberOf(infoAttributes.gt_score),
    holders: {
      count: numberOf(holders.count),
      rest: numberOf(distribution.rest),
      top10: numberOf(distribution.top_10),
      top11to20: numberOf(distribution['11_20']),
      top21to40: numberOf(distribution['21_40']),
    },
    honeypot: honeypot === 'yes' || honeypot === true ? 'yes' : honeypot === 'no' || honeypot === false ? 'no' : null,
    liquidityUsd: numberOf(tokenAttributes.total_reserve_in_usd),
    marketCapUsd: numberOf(tokenAttributes.market_cap_usd) ?? numberOf(tokenAttributes.fdv_usd),
    mint,
    mintAuthority: authorityOf(infoAttributes.mint_authority),
    name: typeof tokenAttributes.name === 'string' ? tokenAttributes.name : 'Unknown token',
    pools,
    priceUsd: numberOf(tokenAttributes.price_usd),
    symbol: typeof tokenAttributes.symbol === 'string' ? tokenAttributes.symbol : '',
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
export function useTokenCard(mint: string) {
  return useQuery({
    queryFn: () => fetchTokenCard(mint),
    queryKey: ['token-card', mint],
    staleTime: 60_000,
  })
}
