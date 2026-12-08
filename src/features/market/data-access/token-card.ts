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

/**
 * GT Score by parts, each 0–100 as the provider gives it. The provider's `creation` part is left
 * out: GeckoTerminal says token age no longer counts in the score, and the part is not explained.
 */
export interface GtScoreParts {
  pool: number | null
  transaction: number | null
  holders: number | null
  info: number | null
}

export interface TokenCardData {
  mint: string
  /** The provider's name, else the symbol; empty when it has neither, and the screen says so. */
  name: string
  symbol: string
  priceUsd: number | null
  change24hPercent: number | null
  marketCapUsd: number | null
  /** The token's own reserve across all its pools: only this token's side of each pool. */
  liquidityUsd: number | null
  /**
   * SOL, USDC and USDT on the other side of the token's listed pools, in USD: the money a holder can
   * sell into, which no one can inflate by minting more of a token. Null when the answer gives no
   * pool composition; `pools` is 0 when no listed pool is against one of them.
   */
  pairedLiquidity: { usd: number; pools: number } | null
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
  /** Null when the provider gives no part of the score. */
  gtScoreParts: GtScoreParts | null
  /** The provider's honeypot check; its "unknown" stays null, like missing data. */
  honeypot: 'yes' | 'no' | null
  /** The developer's holding as a percentage of the total supply. */
  developerSharePercent: number | null
  /** The token's largest pools, largest first, without pools whose figures cannot be right. */
  pools: TokenPool[]
  /**
   * A time by which the provider had already seen holders of this token (ISO 8601): the end of the
   * first week of its holder history. Like a pool's date, it bounds the token's age from below.
   */
  holdersSeenBy: string | null
  /** When Edge fetched the older of the two parts from the provider (ISO 8601). */
  asOf: string
  attribution: Attribution[]
}

/**
 * A pool counts both of its tokens, so a fair pool holds about twice this token's own liquidity
 * across all pools at most. A pool worth more than this many times that is priced off a token whose
 * price is wrong: on 08.12 the provider's three largest USDC pools were $0.87–5.9B against $294M of
 * USDC in all pools, while fair pools of young tokens stayed under 1.9 times.
 */
export const POOL_LIMIT = 2.5

/**
 * SOL (wrapped), USDC and USDT by mint, never by symbol: a fake token can take any symbol. On 08.12
 * a fake "MONERO / USDC" pool showed $5.92B of reserve, of which $7,089 was USDC.
 */
export const MONEY_MINTS: ReadonlySet<string> = new Set([
  'So11111111111111111111111111111111111111112',
  'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
  'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB',
])

/** The provider's holder history over all time comes in weekly points, each dated by its first day. */
const HISTORY_STEP_MS = 7 * 24 * 3_600_000

/** Holder history only sharpens the age: once prices and risk data are in, the card waits this long more. */
export const HISTORY_GRACE_MS = 1_500

function authorityOf(value: unknown): 'renounced' | 'active' | null {
  if (value === 'no') return 'renounced'
  if (typeof value === 'string' && value.length > 0) return 'active'
  return null
}

function gtScorePartsOf(value: unknown): GtScoreParts | null {
  const details = objectOf(value)
  const parts: GtScoreParts = {
    holders: numberOf(details.holders),
    info: numberOf(details.info),
    pool: numberOf(details.pool),
    transaction: numberOf(details.transaction),
  }
  return Object.values(parts).every((part) => part === null) ? null : parts
}

/**
 * A pool without a name from the provider is named by this token's side of the pair, in no
 * language: "BONK / …", or "… / USDC" where the token is the second one.
 */
function poolName(name: string | null, second: boolean, symbol: string): string {
  if (name !== null) return name
  if (symbol === '') return '…'
  return second ? `… / ${symbol}` : `${symbol} / …`
}

function honeypotOf(value: unknown): 'yes' | 'no' | null {
  if (value === 'yes' || value === true) return 'yes'
  if (value === 'no' || value === false) return 'no'
  return null
}

/** Whether a pool's figure can be right next to the token's own liquidity across all pools. */
export function isCrediblePool(pool: TokenPool, tokenLiquidityUsd: number | null): boolean {
  if (pool.liquidityUsd === null || tokenLiquidityUsd === null || tokenLiquidityUsd <= 0) return true
  return pool.liquidityUsd <= POOL_LIMIT * tokenLiquidityUsd
}

/**
 * The end of the first week of the token's holder history (ISO 8601), or null without one. A weekly
 * point is dated by the first day of its week, which can fall before the token existed; by the end
 * of that week the provider had seen holders, so the token existed by then.
 */
export function holdersSeenBy(history: EdgeAnswer | null): string | null {
  if (history === null) return null
  const first = arrayOf(objectOf(objectOf(objectOf(history.data).data).attributes).token_holders_list)
    .map((item) => {
      const [time, count] = arrayOf(item)
      return typeof time === 'string' && (numberOf(count) ?? 0) > 0 ? Date.parse(time) : Number.NaN
    })
    .filter((time) => Number.isFinite(time))
    .reduce((oldest, time) => Math.min(oldest, time), Number.POSITIVE_INFINITY)
  return Number.isFinite(first) ? new Date(first + HISTORY_STEP_MS).toISOString() : null
}

export function toTokenCard(
  mint: string,
  token: EdgeAnswer,
  info: EdgeAnswer,
  history: EdgeAnswer | null = null,
): TokenCardData {
  const tokenAttributes = objectOf(objectOf(objectOf(token.data).data).attributes)
  const infoAttributes = objectOf(objectOf(objectOf(info.data).data).attributes)
  const liquidityUsd = numberOf(tokenAttributes.total_reserve_in_usd)
  const symbol = textOf(tokenAttributes.symbol) ?? ''
  const listed = arrayOf(objectOf(token.data).included)
    .map(objectOf)
    .filter((item) => item.type === 'pool')
    .map((item) => {
      const attributes = objectOf(item.attributes)
      const relationships = objectOf(item.relationships)
      const day = objectOf(objectOf(attributes.transactions).h24)
      // A pool's price change is that of its first (base) token, which may be the other one.
      const baseId = textOf(objectOf(objectOf(relationships.base_token).data).id)
      const quoteId = textOf(objectOf(objectOf(relationships.quote_token).data).id)
      const base = baseId === `solana_${mint}`
      // The other side of the pair, and its liquidity when the provider gives the pool's composition.
      const other = base ? quoteId : quoteId === `solana_${mint}` ? baseId : null
      const baseUsd = numberOf(attributes.base_token_liquidity_usd)
      const quoteUsd = numberOf(attributes.quote_token_liquidity_usd)
      const money = other !== null && MONEY_MINTS.has(other.replace(/^solana_/, ''))
      const pool: TokenPool = {
        address: textOf(attributes.address),
        buys24h: numberOf(day.buys),
        createdAt: textOf(attributes.pool_created_at),
        dex: textOf(objectOf(objectOf(relationships.dex).data).id),
        liquidityUsd: numberOf(attributes.reserve_in_usd),
        name: poolName(textOf(attributes.name), baseId !== null && !base, symbol),
        sells24h: numberOf(day.sells),
        volume24hUsd: numberOf(objectOf(attributes.volume_usd).h24),
      }
      return {
        base,
        change: numberOf(objectOf(attributes.price_change_percentage).h24),
        composition: baseUsd !== null || quoteUsd !== null,
        paired: money ? (base ? quoteUsd : baseUsd) : null,
        pool,
      }
    })
  const credible = listed.filter((item) => isCrediblePool(item.pool, liquidityUsd))
  // Every listed pool counts here, credible or not: its SOL, USDC or USDT side is real either way.
  const paired = listed.map((item) => item.paired).filter((usd): usd is number => usd !== null)
  const pairedLiquidity = listed.some((item) => item.composition)
    ? { pools: paired.length, usd: paired.reduce((sum, usd) => sum + usd, 0) }
    : null
  const holders = objectOf(infoAttributes.holders)
  const distribution = objectOf(holders.distribution_percentage)

  return {
    asOf: olderAsOf(token.asOf, info.asOf),
    attribution: token.attribution,
    change24hPercent: credible.find((item) => item.base)?.change ?? null,
    developerSharePercent: numberOf(infoAttributes.developer_holding_percentage),
    freezeAuthority: authorityOf(infoAttributes.freeze_authority),
    gtScore: numberOf(infoAttributes.gt_score),
    gtScoreParts: gtScorePartsOf(infoAttributes.gt_score_details),
    holders: {
      count: numberOf(holders.count),
      rest: numberOf(distribution.rest),
      top10: numberOf(distribution.top_10),
      top11to20: numberOf(distribution['11_20']),
      top21to40: numberOf(distribution['21_40']),
    },
    holdersSeenBy: holdersSeenBy(history),
    honeypot: honeypotOf(infoAttributes.is_honeypot),
    liquidityUsd,
    marketCapUsd: numberOf(tokenAttributes.market_cap_usd) ?? numberOf(tokenAttributes.fdv_usd),
    mint,
    mintAuthority: authorityOf(infoAttributes.mint_authority),
    name: textOf(tokenAttributes.name) ?? symbol,
    pairedLiquidity,
    pools: credible.map((item) => item.pool).sort((a, b) => (b.liquidityUsd ?? 0) - (a.liquidityUsd ?? 0)),
    priceUsd: numberOf(tokenAttributes.price_usd),
    symbol,
    volume24hUsd: numberOf(objectOf(tokenAttributes.volume_usd).h24),
  }
}

/** What a promise gives within `ms`, or null after that; a failure is null too. */
export function within<T>(promise: Promise<T>, ms: number): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), ms)
  })
  return Promise.race([promise.catch(() => null), late]).finally(() => clearTimeout(timer))
}

export async function fetchTokenCard(mint: string): Promise<TokenCardData> {
  // Holder history is in beta at the provider: without it the age rests on the pools' dates alone.
  // It is asked for together with the other two, and its failure is caught at once.
  const history = getEdge(`/market/token/solana/${mint}/holders-chart?days=max`).catch(() => null)
  const [token, info] = await Promise.all([
    getEdge(`/market/token/solana/${mint}`),
    getEdge(`/market/token/solana/${mint}/info`),
  ])
  return toTokenCard(mint, token, info, await within(history, HISTORY_GRACE_MS))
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
