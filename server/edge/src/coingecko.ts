// CoinGecko client behind the Edge cache. The key never leaves this process: the app
// calls Edge routes, and Edge adds the key header on the way out.

import { TtlCache } from './cache.ts'
import type { EdgeConfig } from './config.ts'
import { HttpError, readCappedJson, UpstreamError } from './http.ts'

export const ATTRIBUTION = {
  coingecko: { text: 'Data provided by CoinGecko', url: 'https://www.coingecko.com/en/api' },
  geckoterminal: { text: 'On-chain data provided by GeckoTerminal', url: 'https://www.geckoterminal.com' },
} as const

/**
 * Nothing older than this is served or kept: the provider allows a cache of at most 24 hours.
 * When a reload fails, the last good answer is served up to this age, marked `stale`.
 */
export const MAX_AGE_MS = 23 * 60 * 60_000

/** The provider has no data for an asset: remembered for five minutes, so a screen does not hammer it. */
export const NO_DATA_TTL_MS = 5 * 60_000

/**
 * The largest provider answer read, unless its request names its own cap (the coin list does): a year
 * of daily prices is far below it. A longer one is never read to the end, so a broken or hostile answer
 * cannot fill this server's memory.
 */
export const MAX_MARKET_ANSWER_BYTES = 4 * 1024 * 1024

/** Cache lifetimes, kept well inside the provider's 24-hour cache limit. */
export const TTL_MS = {
  global: 5 * 60_000,
  simplePrice: 60_000,
  tokenPrice: 45_000,
  tokenInfo: 10 * 60_000,
  pools: 10 * 60_000,
  /** Top holders and the holder-count chart (BETA): they change slowly, one hour is enough. */
  holders: 60 * 60_000,
  /** Locked liquidity of pools: the provider updates it once a day. */
  poolLocks: 60 * 60_000,
  /** Recent trades of a pool: up to 300 trades from the past 24 hours. */
  poolTrades: 60_000,
} as const

export interface PoolTradesSummary {
  pool: string
  token: string | null
  tradeCount: number
  buys: number
  sells: number
  buyVolumeUsd: number
  sellVolumeUsd: number
  buySharePercent: number | null
  sellSharePercent: number | null
  oldestAt: string | null
  newestAt: string | null
}

/** Solana gives at most 40 top holders; the Details section shows all of them. */
const TOP_HOLDERS_SOLANA = '40'

/** Ranges of the holder-count chart: 7 days, 30 days, all time. */
export const HOLDERS_CHART_DAYS = ['7', '30', 'max'] as const
export type HoldersChartDays = (typeof HOLDERS_CHART_DAYS)[number]

/** Pools per lock-data request; the provider takes more on paid plans, the card needs only a few. */
export const MAX_POOLS_PER_REQUEST = 30

const BASE_URL = {
  pro: 'https://pro-api.coingecko.com/api/v3',
  demo: 'https://api.coingecko.com/api/v3',
  public: 'https://api.coingecko.com/api/v3',
} as const

const KEY_HEADER = { pro: 'x-cg-pro-api-key', demo: 'x-cg-demo-api-key' } as const

export type Attribution = Array<{ text: string; url: string }>

export interface MarketResult<T> {
  data: T
  /** ISO time the data was fetched from the provider. Shown in the app as "as of". */
  asOf: string
  cache: 'hit' | 'miss'
  /** Present only when the provider failed and this is the last good answer. */
  stale?: true
  attribution: Attribution
}

export type Fetch = typeof fetch

/** A good answer CoinGecko gave a person's read this recently is the watcher's market check. */
export const MARKET_SEEN_MS = 10 * 60_000

export class CoinGeckoClient {
  readonly cache: TtlCache<unknown>
  upstreamCalls = 0
  /** The watcher's market checks: those that called CoinGecko, and those a person's recent answer stood in for. */
  probeCalls = 0
  probeSeen = 0
  private readonly noData: TtlCache<true>
  private readonly config: EdgeConfig['coingecko']
  private readonly fetchImpl: Fetch
  private readonly now: () => number
  /** CoinGecko's last answer to a person's read on this instance: when, and whether it was good. */
  private lastAnswer: { at: number; ok: boolean } | null = null

  constructor(config: EdgeConfig['coingecko'], fetchImpl: Fetch = fetch, now: () => number = Date.now) {
    this.config = config
    this.fetchImpl = fetchImpl
    this.now = now
    this.cache = new TtlCache<unknown>(5000, now, { maxAgeMs: MAX_AGE_MS })
    this.noData = new TtlCache<true>(2000, now)
  }

  /** Market-wide numbers for the market colour. */
  global(): Promise<MarketResult<unknown>> {
    return this.request('/global', {}, TTL_MS.global, [ATTRIBUTION.coingecko])
  }

  /** Prices of known coins, e.g. ids=solana,usd-coin vs=usd,uah. */
  simplePrice(ids: string[], vs: string[]): Promise<MarketResult<unknown>> {
    return this.request(
      '/simple/price',
      { ids: ids.join(','), vs_currencies: vs.join(','), include_last_updated_at: 'true' },
      TTL_MS.simplePrice,
      [ATTRIBUTION.coingecko],
    )
  }

  /**
   * On-chain token data on Solana, identified by mint address (never by ticker): price, supply,
   * total liquidity and 24-hour volume, with its largest pools. Each pool comes with its
   * composition (the balance and dollar liquidity of each side): `total_reserve_in_usd` is the
   * token's own side only, which a pool of a look-alike token inflates, so the app counts money by
   * the side of SOL, USDC or USDT. The provider takes the composition only with `include=top_pools`.
   */
  solanaToken(address: string): Promise<MarketResult<unknown>> {
    return this.request(
      `/onchain/networks/solana/tokens/${address}`,
      { include: 'top_pools', include_composition: 'true' },
      TTL_MS.tokenInfo,
      [ATTRIBUTION.coingecko, ATTRIBUTION.geckoterminal],
    )
  }

  /**
   * One provider page (up to 20) of a token's pools, by 24-hour volume: the default order puts pools
   * of look-alike tokens with fake liquidity on top. Nothing is filtered here: the token can be the
   * base or the quote of a pool (a stablecoin is almost always the quote), and the app picks.
   */
  solanaTokenPools(address: string): Promise<MarketResult<unknown>> {
    return this.request(
      `/onchain/networks/solana/tokens/${address}/pools`,
      { include: 'dex', page: '1', sort: 'h24_volume_usd_desc' },
      TTL_MS.pools,
      [ATTRIBUTION.coingecko, ATTRIBUTION.geckoterminal],
    )
  }

  /** Holders (count and distribution), issuer rights and GT Score of a Solana token. */
  solanaTokenInfo(address: string): Promise<MarketResult<unknown>> {
    return this.request(`/onchain/networks/solana/tokens/${address}/info`, {}, TTL_MS.tokenInfo, [
      ATTRIBUTION.coingecko,
      ATTRIBUTION.geckoterminal,
    ])
  }

  /**
   * The largest holders of a Solana token with the provider's labels for exchanges and protocols
   * (BETA). Profit-and-loss details stay off: no ranking of traders.
   */
  solanaTopHolders(address: string): Promise<MarketResult<unknown>> {
    return this.request(
      `/onchain/networks/solana/tokens/${address}/top_holders`,
      { holders: TOP_HOLDERS_SOLANA },
      TTL_MS.holders,
      [ATTRIBUTION.coingecko, ATTRIBUTION.geckoterminal],
    )
  }

  /** The number of holders of a Solana token over 7 days, 30 days or all time (BETA). */
  solanaHoldersChart(address: string, days: HoldersChartDays): Promise<MarketResult<unknown>> {
    return this.request(`/onchain/networks/solana/tokens/${address}/holders_chart`, { days }, TTL_MS.holders, [
      ATTRIBUTION.coingecko,
      ATTRIBUTION.geckoterminal,
    ])
  }

  /**
   * Several Solana pools at once: the locked share of their liquidity, their exchange names and their
   * composition (the balance and dollar liquidity of each side).
   */
  solanaPools(addresses: string[]): Promise<MarketResult<unknown>> {
    return this.request(
      `/onchain/networks/solana/pools/multi/${addresses.join(',')}`,
      { include: 'dex', include_composition: 'true' },
      TTL_MS.poolLocks,
      [ATTRIBUTION.coingecko, ATTRIBUTION.geckoterminal],
    )
  }

  /**
   * Recent trades of a Solana pool (up to 300 from the past 24 hours), shaped into buy/sell counts
   * and dollar volume without trader wallet addresses or transaction hashes.
   */
  solanaPoolTrades(poolAddress: string, tokenMint?: string): Promise<MarketResult<PoolTradesSummary>> {
    return this.get(
      `/onchain/networks/solana/pools/${poolAddress}/trades`,
      tokenMint ? { token: tokenMint } : {},
      TTL_MS.poolTrades,
      [ATTRIBUTION.coingecko, ATTRIBUTION.geckoterminal],
      { name: 'summary', transform: (raw) => summarizePoolTrades(poolAddress, tokenMint ?? null, raw) },
    )
  }

  /**
   * A provider answer through the cache. `path` and `query` are the provider's; the answer keeps
   * the time it was fetched. A provider 404 becomes `404 no_data` and is remembered for a while.
   * A shaped answer may read past the usual cap, up to its own `maxBytes`.
   */
  async get<T = unknown>(
    path: string,
    query: Record<string, string>,
    ttlMs: number,
    attribution: Attribution,
    shape?: { name: string; transform: (raw: unknown) => T; maxBytes?: number },
  ): Promise<MarketResult<T>> {
    const search = new URLSearchParams(Object.entries(query).sort(([a], [b]) => a.localeCompare(b)))
    // A shaped answer is cached as shaped (smaller), under its own key.
    const key = `${path}?${search.toString()}${shape ? `#${shape.name}` : ''}`
    if (this.noData.peek(key)) throw noDataError()
    const maxBytes = shape?.maxBytes ?? MAX_MARKET_ANSWER_BYTES
    const load = shape
      ? async () => shape.transform(await this.fetchJson(path, search, maxBytes))
      : () => this.fetchJson(path, search, maxBytes)
    try {
      const cached = await this.cache.get(key, ttlMs, load, {
        staleForMs: MAX_AGE_MS,
        canServeStale: (error) => error instanceof UpstreamError,
      })
      return {
        data: cached.value as T,
        asOf: new Date(cached.storedAt).toISOString(),
        cache: cached.hit ? 'hit' : 'miss',
        ...(cached.stale ? { stale: true as const } : {}),
        attribution,
      }
    } catch (error) {
      if (error instanceof HttpError && error.code === 'no_data') this.noData.set(key, true, NO_DATA_TTL_MS)
      throw error
    }
  }

  /**
   * One uncached price read (SOL in USD), for the watcher (src/probe.ts): the cache would hide a provider
   * that stopped answering. Throws when the provider fails or the answer has no price. Answers `seen`,
   * with no call, when CoinGecko gave a person's read on this instance a good answer in the past ten
   * minutes and nothing since went wrong.
   */
  async probe(): Promise<void | 'seen'> {
    // Until the plan after the free year is chosen, the watcher spends no call while people's reads
    // show CoinGecko answering: a good answer in the past ten minutes is the check.
    const last = this.lastAnswer
    if (last !== null && last.ok && this.now() - last.at <= MARKET_SEEN_MS) {
      this.probeSeen += 1
      return 'seen'
    }
    this.probeCalls += 1
    const answer = await this.fetchJson(
      '/simple/price',
      new URLSearchParams({ ids: 'solana', vs_currencies: 'usd' }),
      4096,
      false,
    )
    const usd = (answer as { solana?: { usd?: unknown } } | null)?.solana?.usd
    if (typeof usd !== 'number' || !Number.isFinite(usd) || usd <= 0) throw new UpstreamError(0)
  }

  private request(
    path: string,
    query: Record<string, string>,
    ttlMs: number,
    attribution: Attribution,
  ): Promise<MarketResult<unknown>> {
    return this.get(path, query, ttlMs, attribution)
  }

  /**
   * One call to CoinGecko. A person's read (`forPerson`) also leaves how it went for the watcher: a
   * readable answer is good, no answer, a refusal or an unreadable one is not, and 404 (no data for
   * that asset) says neither.
   */
  private async fetchJson(path: string, search: URLSearchParams, maxBytes: number, forPerson = true): Promise<unknown> {
    const { plan, apiKey } = this.config
    const url = `${BASE_URL[plan]}${path}${search.size ? `?${search.toString()}` : ''}`
    const headers: Record<string, string> = { accept: 'application/json' }
    if (plan !== 'public' && apiKey) headers[KEY_HEADER[plan]] = apiKey
    this.upstreamCalls += 1
    const answered = (ok: boolean) => {
      if (forPerson) this.lastAnswer = { at: this.now(), ok }
    }
    let response: Response
    try {
      response = await this.fetchImpl(url, { headers, signal: AbortSignal.timeout(10_000) })
    } catch {
      answered(false)
      throw new UpstreamError(0)
    }
    // Never echo the upstream body: it can quote request headers.
    if (response.status === 404) {
      await response.body?.cancel().catch(() => {})
      throw noDataError()
    }
    if (!response.ok) {
      await response.body?.cancel().catch(() => {})
      answered(false)
      throw new UpstreamError(response.status)
    }
    // An answer past the cap counts as the provider failing: the last good answer is served, if any.
    const answer = await readCappedJson(response, maxBytes)
    answered(answer !== null)
    if (answer === null) throw new UpstreamError(0)
    return answer.value
  }
}

function noDataError(): HttpError {
  return new HttpError(404, 'no_data', 'the provider has no data for this asset')
}

const SOLANA_ADDRESS = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/
const COIN_ID = /^[a-z0-9-]{1,64}$/
const VS_CURRENCY = /^[a-z]{3,5}$/

export function isSolanaAddress(value: string): boolean {
  return SOLANA_ADDRESS.test(value)
}

export function parseList(value: string | null, pattern: RegExp, max: number): string[] | null {
  if (!value) return null
  const items = [...new Set(value.split(',').map((item) => item.trim().toLowerCase()))].filter(Boolean)
  if (items.length === 0 || items.length > max || !items.every((item) => pattern.test(item))) return null
  return items.sort()
}

/** Comma-separated Solana addresses, kept exactly as written: base58 is case-sensitive. */
export function parseSolanaAddresses(value: string | null, max: number): string[] | null {
  if (!value) return null
  const items = [...new Set(value.split(',').map((item) => item.trim()))].filter(Boolean)
  if (items.length === 0 || items.length > max || !items.every(isSolanaAddress)) return null
  return items.sort()
}

/** The chart range; absent means 7 days, as at the provider. */
export function parseHoldersChartDays(value: string | null): HoldersChartDays | null {
  if (value === null) return '7'
  return HOLDERS_CHART_DAYS.find((days) => days === value) ?? null
}

export const PATTERNS = { COIN_ID, VS_CURRENCY } as const

function tradeNumber(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value)
    return Number.isFinite(parsed) ? parsed : null
  }
  return null
}

/**
 * Summarises a pool's recent trades for `token` (when given) or the pool's base token.
 * Direction checks `to_token_address === token` (buy) and `from_token_address === token` (sell)
 * first, so pools where the token is the quote side are never inverted. Anomalous trades are skipped.
 */
export function summarizePoolTrades(pool: string, token: string | null, raw: unknown): PoolTradesSummary {
  const rows = Array.isArray((raw as { data?: unknown })?.data) ? ((raw as { data: unknown[] }).data ?? []) : []
  let buys = 0
  let sells = 0
  let buyVolumeUsd = 0
  let sellVolumeUsd = 0
  let oldestMs = Number.POSITIVE_INFINITY
  let newestMs = Number.NEGATIVE_INFINITY
  let oldestAt: string | null = null
  let newestAt: string | null = null

  for (const row of rows) {
    const attrs =
      row &&
      typeof row === 'object' &&
      (row as { attributes?: unknown }).attributes &&
      typeof (row as { attributes?: unknown }).attributes === 'object'
        ? ((row as { attributes: Record<string, unknown> }).attributes ?? {})
        : null
    if (!attrs || attrs.is_anomalous === true) continue

    const from = typeof attrs.from_token_address === 'string' ? attrs.from_token_address : null
    const to = typeof attrs.to_token_address === 'string' ? attrs.to_token_address : null
    let side: 'buy' | 'sell' | null = null
    if (token && (from === token || to === token)) {
      side = to === token ? 'buy' : 'sell'
    } else if (attrs.kind === 'buy' || attrs.kind === 'sell') {
      side = attrs.kind
    }
    if (!side) continue

    const volume = Math.max(0, tradeNumber(attrs.volume_in_usd) ?? 0)
    if (side === 'buy') {
      buys += 1
      buyVolumeUsd += volume
    } else {
      sells += 1
      sellVolumeUsd += volume
    }

    const iso = typeof attrs.block_timestamp === 'string' ? attrs.block_timestamp : null
    const time = iso ? Date.parse(iso) : Number.NaN
    if (iso && Number.isFinite(time)) {
      if (time < oldestMs) {
        oldestMs = time
        oldestAt = iso
      }
      if (time > newestMs) {
        newestMs = time
        newestAt = iso
      }
    }
  }

  const totalVolume = buyVolumeUsd + sellVolumeUsd
  const buySharePercent = totalVolume > 0 ? Math.round((buyVolumeUsd / totalVolume) * 100) : null
  const sellSharePercent = buySharePercent === null ? null : 100 - buySharePercent

  return {
    pool,
    token,
    tradeCount: buys + sells,
    buys,
    sells,
    buyVolumeUsd: Math.round(buyVolumeUsd * 100) / 100,
    sellVolumeUsd: Math.round(sellVolumeUsd * 100) / 100,
    buySharePercent,
    sellSharePercent,
    oldestAt,
    newestAt,
  }
}
