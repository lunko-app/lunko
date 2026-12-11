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
import { toTopHolders, type TopHolder } from '@/features/market/data-access/token-details'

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
  /** SOL, USDC or USDT on the other side of this pool, when the answer gives the pool's composition. */
  money: PoolMoney | null
}

export interface PoolMoney {
  symbol: string
  usd: number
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
  /** The provider's token logo (https only, placeholder URLs dropped); falls back to first letter. */
  imageUrl?: string | null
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
  /**
   * The largest holders (up to 40) with each one's role, as the top-10 signal reads them (A-11), and
   * when Edge fetched them. Null when the list did not come in time: then the signal falls back to
   * the provider's own top-10 share, pools and exchanges included.
   */
  holderList: { asOf: string; holders: TopHolder[] } | null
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
export const MONEY_TOKENS: ReadonlyMap<string, string> = new Map([
  ['So11111111111111111111111111111111111111112', 'SOL'],
  ['EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', 'USDC'],
  ['Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB', 'USDT'],
])

/** Edge takes at most this many pools in one request for their composition. */
const MONEY_POOLS_MAX = 30

/** Once prices and risk data are in, the card waits this long more for the busiest pools' money. */
export const MONEY_GRACE_MS = 2_500

/**
 * The sides of a provider's pool record for this token: whether the token is the first (base) one,
 * which token is on the other side, and that side's value when the record has the composition.
 */
function sidesOf(mint: string, item: Record<string, unknown>) {
  const attributes = objectOf(item.attributes)
  const relationships = objectOf(item.relationships)
  const own = `solana_${mint}`
  const baseId = textOf(objectOf(objectOf(relationships.base_token).data).id)
  const quoteId = textOf(objectOf(objectOf(relationships.quote_token).data).id)
  const base = baseId === own
  const other = base ? quoteId : quoteId === own ? baseId : null
  const baseUsd = numberOf(attributes.base_token_liquidity_usd)
  const quoteUsd = numberOf(attributes.quote_token_liquidity_usd)
  const symbol = other === null ? undefined : MONEY_TOKENS.get(other.replace(/^solana_/, ''))
  const usd = base ? quoteUsd : baseUsd
  return {
    base,
    composition: baseUsd !== null || quoteUsd !== null,
    /** The token is the second side of a pair whose first side is known. */
    second: baseId !== null && !base,
    money: symbol !== undefined && usd !== null ? { symbol, usd } : null,
    /** The other side is SOL, USDC or USDT, whether or not its value is known. */
    againstMoney: symbol !== undefined,
  }
}

/**
 * SOL, USDC and USDT against the token across pool records, each pool counted once by its address
 * (a later record of the same pool wins); null when no record has the composition.
 */
function moneyOf(mint: string, items: Record<string, unknown>[]): { usd: number; pools: number } | null {
  const byPool = new Map<string, number>()
  let composition = false
  items.forEach((item, index) => {
    const side = sidesOf(mint, item)
    composition = composition || side.composition
    if (side.money !== null) byPool.set(textOf(objectOf(item.attributes).address) ?? `#${index}`, side.money.usd)
  })
  if (!composition) return null
  const money = [...byPool.values()]
  return { pools: money.length, usd: money.reduce((sum, usd) => sum + usd, 0) }
}

/**
 * The token's busiest pools against SOL, USDC or USDT, with their composition: the pools route
 * (sorted by 24-hour volume) names them, the multi-pool route gives their composition. The token
 * route's three "largest pools" can all be against fake tokens (USDC and SOL on 08.12), and one small
 * real pool among them would hide the rest, so the busiest ones are always asked for.
 */
export async function busiestMoneyPools(mint: string): Promise<Record<string, unknown>[]> {
  const list = await getEdge(`/market/token/solana/${mint}/pools`)
  const addresses = arrayOf(objectOf(list.data).data)
    .map(objectOf)
    .filter((item) => sidesOf(mint, item).againstMoney)
    .map((item) => textOf(objectOf(item.attributes).address))
    .filter((address): address is string => address !== null)
    .slice(0, MONEY_POOLS_MAX)
  if (addresses.length === 0) return []
  return poolRecords(await getEdge(`/market/pools/solana/multi?addresses=${addresses.join(',')}`), 'data')
}

/** The provider's holder history over all time comes in weekly points, each dated by its first day. */
const HISTORY_STEP_MS = 7 * 24 * 3_600_000

/** Holder history only sharpens the age: once prices and risk data are in, the card waits this long more. */
export const HISTORY_GRACE_MS = 1_500

/** The top-10 signal needs the holder list to leave pools and exchanges out: the card waits this long more for it. */
export const HOLDERS_GRACE_MS = 2_500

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

/** The addresses of pool records: a holder at one of them is the token's pool. */
function addressesOf(items: Record<string, unknown>[]): Set<string> {
  return new Set(
    items.flatMap((item) => {
      const address = textOf(objectOf(item.attributes).address)
      return address === null ? [] : [address]
    }),
  )
}

const KNOWN_TOKEN_IMAGES: ReadonlyMap<string, string> = new Map([
  [
    'SKRbvo6Gf7GondiT3BbTfuRDPqLWei4j2Qy2NPGZhW3',
    'https://coin-images.coingecko.com/coins/images/70974/large/seeker-logo.jpg?1764922774',
  ],
  [
    'Xsc9qvGR1efVDFGLrVsmkzv3qi45LTBjeUKSPmx9qEh',
    'https://coin-images.coingecko.com/coins/images/55633/large/Ticker_NVDA__Company_Name_NVIDIA_Corp__size_200x200_2x.png?1746862704',
  ],
  [
    'So11111111111111111111111111111111111111112',
    'https://coin-images.coingecko.com/coins/images/21629/large/solana.jpg?1696520989',
  ],
  [
    'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
    'https://coin-images.coingecko.com/coins/images/6319/large/USDC.png?1769615602',
  ],
  [
    'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB',
    'https://coin-images.coingecko.com/coins/images/325/large/Tether.png?1696501661',
  ],
])

/** Accepts only real https token logos, dropping CoinGecko's `missing.png` placeholder; falls back to verified known logos by mint. */
function tokenImageOf(value: unknown, mint: string): string | null {
  const url = textOf(value)
  if (url && url.startsWith('https://') && !/(?:^|\/)missing(?:_[a-z]+)?\.png(?:\?|$)/i.test(url)) {
    return url
  }
  return KNOWN_TOKEN_IMAGES.get(mint) ?? null
}

/** The holder list with roles, told apart by the pools the card knows; null when it did not come. */
function holderListOf(mint: string, holders: EdgeAnswer | null, pools: Record<string, unknown>[]) {
  return holders === null
    ? null
    : { asOf: holders.asOf, holders: toTopHolders(holders, { mint, pools: addressesOf(pools) }) }
}

export function toTokenCard(
  mint: string,
  token: EdgeAnswer,
  info: EdgeAnswer,
  history: EdgeAnswer | null = null,
  topHolders: EdgeAnswer | null = null,
): TokenCardData {
  const tokenAttributes = objectOf(objectOf(objectOf(token.data).data).attributes)
  const infoAttributes = objectOf(objectOf(objectOf(info.data).data).attributes)
  const liquidityUsd = numberOf(tokenAttributes.total_reserve_in_usd)
  const symbol = textOf(tokenAttributes.symbol) ?? ''
  const listed = poolRecords(token).map((item) => poolEntry(mint, item, symbol))
  const credible = listed.filter((item) => isCrediblePool(item.pool, liquidityUsd))
  // Every listed pool counts here, credible or not: its SOL, USDC or USDT side is real either way.
  const pairedLiquidity = moneyOf(
    mint,
    listed.map((entry) => entry.item),
  )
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
    holderList: holderListOf(mint, topHolders, poolRecords(token)),
    holdersSeenBy: holdersSeenBy(history),
    honeypot: honeypotOf(infoAttributes.is_honeypot),
    imageUrl: tokenImageOf(tokenAttributes.image_url, mint),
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

/** The pool records of a provider's answer: the token route's `included`, or a pools route's `data`. */
function poolRecords(answer: EdgeAnswer, key: 'included' | 'data' = 'included'): Record<string, unknown>[] {
  return arrayOf(objectOf(answer.data)[key])
    .map(objectOf)
    .filter((item) => item.type === 'pool')
}

/** A provider's pool record as the card keeps it, with the token's side and the pool's price change. */
function poolEntry(mint: string, item: Record<string, unknown>, symbol: string) {
  const attributes = objectOf(item.attributes)
  const relationships = objectOf(item.relationships)
  const day = objectOf(objectOf(attributes.transactions).h24)
  // A pool's price change is that of its first (base) token, which may be the other one.
  const { base, money, second } = sidesOf(mint, item)
  const pool: TokenPool = {
    address: textOf(attributes.address),
    buys24h: numberOf(day.buys),
    createdAt: textOf(attributes.pool_created_at),
    dex: textOf(objectOf(objectOf(relationships.dex).data).id),
    liquidityUsd: numberOf(attributes.reserve_in_usd),
    money,
    name: poolName(textOf(attributes.name), second, symbol),
    sells24h: numberOf(day.sells),
    volume24hUsd: numberOf(objectOf(attributes.volume_usd).h24),
  }
  return { base, change: numberOf(objectOf(attributes.price_change_percentage).h24), item, pool }
}

/** The details list at most this many pools, as many as the token route's "largest pools". */
export const POOL_ROWS = 3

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
  const answers = Promise.all([getEdge(`/market/token/solana/${mint}`), getEdge(`/market/token/solana/${mint}/info`)])
  // The busiest pools are asked for at once too. Without them (a failure, a slow answer) the money
  // side comes from the largest pools alone.
  const busiest = busiestMoneyPools(mint).catch(() => null)
  // So is the holder list (beta at the provider): without it the top-10 signal counts every holder.
  const holders = getEdge(`/market/token/solana/${mint}/holders`).catch(() => null)
  const [token, info] = await answers
  const [past, pools, top] = await Promise.all([
    within(history, HISTORY_GRACE_MS),
    within(busiest, MONEY_GRACE_MS),
    within(holders, HOLDERS_GRACE_MS),
  ])
  const card = toTokenCard(mint, token, info, past, top)
  if (pools === null || pools.length === 0) return card
  // Each pool once, by address; the busiest pools' records come later and win.
  const merged = [
    ...new Map(
      [...poolRecords(token), ...pools].map((item, index) => [
        textOf(objectOf(item.attributes).address) ?? `#${index}`,
        item,
      ]),
    ).values(),
  ]
  // The details list the pools with the most SOL, USDC and USDT against the token, the same measure
  // as the total: the largest pools can all be against fake tokens (SOL on 08.12: three MONERO / SOL
  // pools, made three days before). Their dates also date the token, so a fake pool no longer makes
  // an old token look new while its holder history is still on the way.
  const rows = merged
    .map((item) => poolEntry(mint, item, card.symbol).pool)
    .filter((pool) => (pool.money?.usd ?? 0) > 0)
    .sort((a, b) => (b.money?.usd ?? 0) - (a.money?.usd ?? 0))
    .slice(0, POOL_ROWS)
  return {
    ...card,
    // Every pool the card has seen tells a pool among the holders apart, not only the listed ones.
    holderList: holderListOf(mint, top, merged),
    pairedLiquidity: moneyOf(mint, merged) ?? card.pairedLiquidity,
    pools: rows.length > 0 ? rows : card.pools,
  }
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
