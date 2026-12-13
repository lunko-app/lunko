// The Market screen: sections, movers, trending, search, the asset page and its charts. Coins come
// from CoinGecko; Solana tokens known only on-chain and tokenized stocks are priced from GeckoTerminal.
// Answers are shaped here, so the app reads one item format whatever the source; each keeps the
// oldest "as of" time of the data it was built from, and its attribution lines.

import {
  ATTRIBUTION,
  PATTERNS,
  isSolanaAddress,
  type Attribution,
  type CoinGeckoClient,
  type MarketResult,
} from './coingecko.ts'
import type { DflowClient, Equity } from './dflow.ts'
import { HttpError } from './http.ts'

export const SECTIONS = ['crypto', 'memes', 'rwa', 'stocks'] as const
export type Section = (typeof SECTIONS)[number]
export const SORTS = ['cap', 'volume', 'gainers', 'losers'] as const
export type Sort = (typeof SORTS)[number]
export const PAGE_SIZE = 50
export const MAX_PAGE = 5
export const COIN_CHART_DAYS = ['1', '7', '30', '90', '365', 'max'] as const
export type CoinChartDays = (typeof COIN_CHART_DAYS)[number]
/** Candles of a coin: the provider has none shorter than 30 minutes, so none for an hour. */
export const COIN_OHLC_DAYS = ['1', '7', '30', '365', 'max'] as const
export type CoinOhlcDays = (typeof COIN_OHLC_DAYS)[number]
export const TOKEN_CHART_RANGES = ['1h', '1d', '7d', '30d', '90d', '1y', 'max'] as const
export type TokenChartRange = (typeof TOKEN_CHART_RANGES)[number]

/** SOL is traded as wrapped SOL. */
export const WSOL_MINT = 'So11111111111111111111111111111111111111112'
const USDC_MINT = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v'
const USDT_MINT = 'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB'

/** Movers leave out thin markets: less than this 24-hour volume never tops a list. */
export const MIN_MOVER_VOLUME_USD = 100_000

const CATEGORY: Record<Exclude<Section, 'stocks'>, string> = {
  crypto: 'solana-ecosystem',
  memes: 'solana-meme-coins',
  rwa: 'real-world-assets-rwa',
}

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const TTL = {
  list: 5 * MINUTE,
  coinMints: 12 * HOUR,
  stablecoins: 12 * HOUR,
  trendingCoins: 10 * MINUTE,
  trendingPools: 5 * MINUTE,
  search: 10 * MINUTE,
  coin: 2 * MINUTE,
  stockNames: 12 * HOUR,
  stockPrices: 5 * MINUTE,
} as const

const COIN_CHART_TTL: Record<CoinChartDays, number> = {
  '1': 5 * MINUTE,
  '7': 15 * MINUTE,
  '30': HOUR,
  '90': 6 * HOUR,
  '365': 6 * HOUR,
  max: 6 * HOUR,
}

/**
 * The provider answers at most half a year of candles a call (`before_timestamp` pages back), so a
 * year is two pages and the whole history up to six: about three years, older than any pool there.
 */
const TOKEN_CHART: Record<
  TokenChartRange,
  { timeframe: string; aggregate: string; limit: string; ttl: number; pages?: number; spanSeconds?: number }
> = {
  // A range is a span of time, not a count of candles: a quiet pool has no candle for a minute without trades,
  // so its last 60 minute candles can reach back hours. Each range keeps only its span before the newest candle.
  '1h': { timeframe: 'minute', aggregate: '1', limit: '60', ttl: 2 * MINUTE, spanSeconds: 3_600 },
  '1d': { timeframe: 'minute', aggregate: '15', limit: '96', ttl: 5 * MINUTE, spanSeconds: 86_400 },
  '7d': { timeframe: 'hour', aggregate: '1', limit: '168', ttl: 15 * MINUTE, spanSeconds: 7 * 86_400 },
  '30d': { timeframe: 'hour', aggregate: '4', limit: '180', ttl: HOUR, spanSeconds: 30 * 86_400 },
  '90d': { timeframe: 'day', aggregate: '1', limit: '90', ttl: 6 * HOUR, spanSeconds: 90 * 86_400 },
  '1y': { timeframe: 'day', aggregate: '1', limit: '365', ttl: 6 * HOUR, pages: 2, spanSeconds: 365 * 86_400 },
  // The provider's longest answer: about 2.7 years of days, the whole life of almost every token.
  max: { timeframe: 'day', aggregate: '1', limit: '1000', ttl: 6 * HOUR, pages: 6 },
}

const COINGECKO: Attribution = [ATTRIBUTION.coingecko]
const ONCHAIN: Attribution = [ATTRIBUTION.coingecko, ATTRIBUTION.geckoterminal]

export interface MarketItem {
  kind: 'coin' | 'token' | 'stock'
  /** CoinGecko coin id for a coin; the mint for a token or a stock. */
  id: string
  symbol: string
  name: string
  image: string | null
  /** The Solana mint to buy or sell; null when the asset has none. */
  mint: string | null
  price: number | null
  change24h: number | null
  marketCap: number | null
  volume24h: number | null
  rank: number | null
  stock: { ticker: string; provider: string } | null
}

export interface ListPage {
  section: Section
  sort: Sort
  page: number
  pageSize: number
  total: number
  items: MarketItem[]
}

interface CoinMints {
  /** CoinGecko coin id → Solana mint. */
  byId: Map<string, string>
  /** Solana mint → CoinGecko coin id. */
  byMint: Map<string, string>
}

interface MarketsRow {
  id: string
  symbol: string
  name: string
  image?: string | null
  current_price?: number | null
  market_cap?: number | null
  market_cap_rank?: number | null
  total_volume?: number | null
  price_change_percentage_24h?: number | null
}

/** A number from a number or a numeric string; null for anything else. */
function num(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null
  if (typeof value === 'string' && value.trim() !== '') {
    const number = Number(value)
    return Number.isFinite(number) ? number : null
  }
  return null
}

/** A market cap of 0 means "unknown" at the provider. */
function cap(value: unknown): number | null {
  const number = num(value)
  return number && number > 0 ? number : null
}

/** "$1,234,567.89" → 1234567.89. */
function money(value: unknown): number | null {
  if (typeof value !== 'string') return num(value)
  return num(value.replace(/[^0-9.]/g, ''))
}

function image(value: unknown): string | null {
  return typeof value === 'string' && value.startsWith('https://') && !value.endsWith('/missing.png') ? value : null
}

function text(value: unknown, max = 80): string {
  return typeof value === 'string' ? value.slice(0, max) : ''
}

function chunks<T>(items: T[], size: number): T[][] {
  const out: T[][] = []
  for (let index = 0; index < items.length; index += size) out.push(items.slice(index, index + size))
  return out
}

/** Merges several answers into one: the oldest time, a hit only if all were hits, every attribution once. */
function combine<T>(
  data: T,
  parts: Array<MarketResult<unknown> | { asOf: string; cache: 'hit' | 'miss'; stale?: true }>,
  attribution: Attribution,
): MarketResult<T> {
  const asOf = parts.map((part) => part.asOf).sort()[0] ?? new Date().toISOString()
  const stale = parts.some((part) => part.stale)
  return {
    data,
    asOf,
    cache: parts.every((part) => part.cache === 'hit') ? 'hit' : 'miss',
    ...(stale ? { stale: true as const } : {}),
    attribution,
  }
}

function sortItems(items: MarketItem[], sort: Sort): MarketItem[] {
  const desc = (a: number | null, b: number | null) => (b ?? Number.NEGATIVE_INFINITY) - (a ?? Number.NEGATIVE_INFINITY)
  switch (sort) {
    case 'cap':
      return [...items].sort((a, b) => desc(a.marketCap, b.marketCap) || desc(a.volume24h, b.volume24h))
    case 'volume':
      return [...items].sort((a, b) => desc(a.volume24h, b.volume24h))
    case 'gainers':
    case 'losers': {
      const movers = items.filter((item) => (item.volume24h ?? 0) >= MIN_MOVER_VOLUME_USD && item.change24h !== null)
      const sign = sort === 'gainers' ? 1 : -1
      return movers.sort((a, b) => sign * ((b.change24h ?? 0) - (a.change24h ?? 0)))
    }
  }
}

export function parseListQuery(search: URLSearchParams): { section: Section; sort: Sort; page: number } {
  const section = SECTIONS.find((value) => value === search.get('section'))
  const sort = SORTS.find((value) => value === (search.get('sort') ?? 'cap'))
  const pageText = search.get('page') ?? '1'
  const page = Number(pageText)
  if (!section) throw new HttpError(400, 'invalid_query', 'section: crypto, memes, rwa or stocks')
  if (!sort) throw new HttpError(400, 'invalid_query', 'sort: cap, volume, gainers or losers')
  if (!/^[1-9]$/.test(pageText) || page > MAX_PAGE) throw new HttpError(400, 'invalid_query', `page: 1–${MAX_PAGE}`)
  return { section, sort, page }
}

/** Search text: 1–64 characters, no control characters. */
export function parseSearchQuery(value: string | null): string {
  const query = (value ?? '').trim()
  if (query.length === 0 || query.length > 64 || /[\u0000-\u001f\u007f]/.test(query)) {
    throw new HttpError(400, 'invalid_query', 'q: 1–64 characters')
  }
  return query
}

export function parseCoinId(value: string | undefined): string {
  if (!value || !PATTERNS.COIN_ID.test(value)) throw new HttpError(400, 'invalid_coin', 'id: a CoinGecko coin id')
  return value
}

export function parseCoinChartDays(value: string | null): CoinChartDays {
  const days = COIN_CHART_DAYS.find((option) => option === (value ?? '7'))
  if (!days) throw new HttpError(400, 'invalid_query', 'days: 1, 7, 30, 90, 365 or max')
  return days
}

export function parseCoinOhlcDays(value: string | null): CoinOhlcDays {
  const days = COIN_OHLC_DAYS.find((option) => option === value)
  if (!days) throw new HttpError(400, 'invalid_query', 'days: 1, 7, 30, 365 or max')
  return days
}

export function parseTokenChartRange(value: string | null): TokenChartRange {
  const range = TOKEN_CHART_RANGES.find((option) => option === (value ?? '7d'))
  if (!range) throw new HttpError(400, 'invalid_query', 'range: 1h, 1d, 7d, 30d, 90d, 1y or max')
  return range
}

/** Plain text from the provider's HTML description, cut at a word near `max` characters. */
export function plainDescription(html: unknown, max = 600): string | null {
  if (typeof html !== 'string') return null
  const plain = html
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\s+/g, ' ')
    .trim()
  if (!plain) return null
  if (plain.length <= max) return plain
  const cut = plain.slice(0, max)
  const space = cut.lastIndexOf(' ')
  return `${cut.slice(0, space > max * 0.6 ? space : max).trimEnd()}…`
}

export class MarketScreen {
  private readonly cg: CoinGeckoClient
  private readonly dflow: DflowClient

  constructor(cg: CoinGeckoClient, dflow: DflowClient) {
    this.cg = cg
    this.dflow = dflow
  }

  /** CoinGecko coins that live on Solana, both ways. Built from the 3.8 MB coin list, kept as a map. */
  private coinMints(): Promise<MarketResult<CoinMints>> {
    return this.cg.get('/coins/list', { include_platform: 'true' }, TTL.coinMints, COINGECKO, {
      name: 'solana-mints',
      // The list grows with every coin listed: near the usual 4 MiB already, it reads up to 16 MiB.
      maxBytes: 16 * 1024 * 1024,
      transform: (raw) => {
        const byId = new Map<string, string>([['solana', WSOL_MINT]])
        const byMint = new Map<string, string>([[WSOL_MINT, 'solana']])
        for (const coin of Array.isArray(raw) ? raw : []) {
          const id = (coin as { id?: unknown }).id
          const mint = (coin as { platforms?: Record<string, unknown> }).platforms?.solana
          if (typeof id === 'string' && typeof mint === 'string' && isSolanaAddress(mint)) {
            byId.set(id, mint)
            if (!byMint.has(mint)) byMint.set(mint, id)
          }
        }
        return { byId, byMint }
      },
    })
  }

  /** Ids of stablecoins, kept out of the crypto and RWA sections. */
  private stablecoins(): Promise<MarketResult<Set<string>>> {
    return this.cg.get(
      '/coins/markets',
      { vs_currency: 'usd', category: 'stablecoins', order: 'market_cap_desc', per_page: '250', page: '1' },
      TTL.stablecoins,
      COINGECKO,
      {
        name: 'ids',
        transform: (raw) => new Set((Array.isArray(raw) ? raw : []).map((row) => String((row as MarketsRow).id))),
      },
    )
  }

  private markets(query: Record<string, string>): Promise<MarketResult<MarketsRow[]>> {
    return this.cg.get(
      '/coins/markets',
      { vs_currency: 'usd', per_page: '250', page: '1', ...query },
      TTL.list,
      COINGECKO,
      {
        name: 'rows',
        transform: (raw) => (Array.isArray(raw) ? (raw as MarketsRow[]) : []),
      },
    )
  }

  private async equitiesOrNone(): Promise<{
    list: Equity[]
    asOf: string
    cache: 'hit' | 'miss'
    stale?: true
  } | null> {
    try {
      return await this.dflow.equities()
    } catch {
      return null
    }
  }

  private coinItem(row: MarketsRow, mints: CoinMints, stocks: Map<string, Equity>): MarketItem {
    const mint = mints.byId.get(row.id) ?? null
    const stock = mint ? stocks.get(mint) : undefined
    return {
      kind: stock ? 'stock' : 'coin',
      id: row.id,
      symbol: text(row.symbol, 24).toUpperCase(),
      name: text(row.name),
      image: image(row.image),
      mint,
      price: num(row.current_price),
      change24h: num(row.price_change_percentage_24h),
      marketCap: cap(row.market_cap),
      volume24h: num(row.total_volume),
      rank: num(row.market_cap_rank),
      stock: stock ? { ticker: stock.ticker, provider: stock.provider } : null,
    }
  }

  async list(section: Section, sort: Sort, page: number): Promise<MarketResult<ListPage>> {
    const result = section === 'stocks' ? await this.stockItems() : await this.categoryItems(section)
    const sorted = sortItems(result.data, sort)
    const items = sorted.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE)
    return { ...result, data: { section, sort, page, pageSize: PAGE_SIZE, total: sorted.length, items } }
  }

  private async categoryItems(section: Exclude<Section, 'stocks'>): Promise<MarketResult<MarketItem[]>> {
    const [rows, mints, stables, equities, realWorld] = await Promise.all([
      this.markets({ category: CATEGORY[section], order: 'market_cap_desc' }),
      this.coinMints(),
      this.stablecoins(),
      this.equitiesOrNone(),
      // Real-world assets have their own section: crypto leaves out the same top 250 the RWA section
      // lists, from the same cached answer.
      section === 'crypto' ? this.markets({ category: CATEGORY.rwa, order: 'market_cap_desc' }) : null,
    ])
    const realWorldIds = new Set((realWorld?.data ?? []).map((row) => row.id))
    const stockMints = new Map((equities?.list ?? []).map((equity) => [equity.mint, equity]))
    const items = rows.data
      .filter((row) => mints.data.byId.has(row.id) && !stables.data.has(row.id) && !realWorldIds.has(row.id))
      .map((row) => this.coinItem(row, mints.data, new Map()))
      // Tokenized stocks have their own section.
      .filter((item) => !(item.mint && stockMints.has(item.mint)))
    return combine(items, realWorld ? [rows, mints, stables, realWorld] : [rows, mints, stables], COINGECKO)
  }

  /** Tradable tokenized stocks, priced from CoinGecko where it lists them and on-chain otherwise. */
  async stockItems(): Promise<MarketResult<MarketItem[]>> {
    const [equities, mints] = await Promise.all([this.dflow.equities(), this.coinMints()])
    const allMints = [...new Set(equities.list.map((equity) => equity.mint))].sort()
    const coinIds = [
      ...new Set(allMints.map((mint) => mints.data.byMint.get(mint)).filter((id) => id !== undefined)),
    ].sort()
    const unlisted = allMints.filter((mint) => !mints.data.byMint.has(mint))
    const [coins, prices, names] = await Promise.all([
      coinIds.length ? this.markets({ ids: coinIds.join(',') }) : null,
      Promise.all(
        chunks(allMints, 100).map((chunk) =>
          this.cg.get<OnchainPrices>(
            `/onchain/simple/networks/solana/token_price/${chunk.join(',')}`,
            { include_24hr_price_change: 'true', include_24hr_vol: 'true', include_market_cap: 'true' },
            TTL.stockPrices,
            ONCHAIN,
          ),
        ),
      ),
      // Names and pictures of stocks CoinGecko does not list; a stock without them keeps its ticker.
      Promise.all(chunks(unlisted, 50).map((chunk) => this.tokenNames(chunk))),
    ])
    const rows = new Map((coins?.data ?? []).map((row) => [row.id, row]))
    const price = mergePrices(prices.map((part) => part.data))
    const meta = new Map(names.flatMap((part) => (part ? [...part.data] : [])))
    const items = equities.list.map((equity): MarketItem => {
      const row = rows.get(mints.data.byMint.get(equity.mint) ?? '')
      const own = meta.get(equity.mint)
      return {
        kind: 'stock',
        id: equity.mint,
        symbol: equity.ticker,
        name: text(row?.name) || own?.name || equity.ticker,
        image: image(row?.image) ?? own?.image ?? null,
        mint: equity.mint,
        price: num(row?.current_price) ?? price.price.get(equity.mint) ?? null,
        change24h: num(row?.price_change_percentage_24h) ?? price.change.get(equity.mint) ?? null,
        marketCap: cap(row?.market_cap) ?? price.marketCap.get(equity.mint) ?? null,
        volume24h: num(row?.total_volume) ?? price.volume.get(equity.mint) ?? null,
        rank: num(row?.market_cap_rank),
        stock: { ticker: equity.ticker, provider: equity.provider },
      }
    })
    const parts = [equities, mints, ...prices, ...(coins ? [coins] : []), ...names.filter((part) => part !== null)]
    return combine(items, parts, ONCHAIN)
  }

  private async tokenNames(
    mints: string[],
  ): Promise<MarketResult<Map<string, { name: string; image: string | null }>> | null> {
    try {
      return await this.cg.get(
        `/onchain/networks/solana/tokens/multi/${mints.join(',')}`,
        {},
        TTL.stockNames,
        ONCHAIN,
        {
          name: 'names',
          transform: (raw) => {
            const names = new Map<string, { name: string; image: string | null }>()
            for (const token of ((raw as { data?: unknown[] })?.data ?? []) as Array<{
              attributes?: Record<string, unknown>
            }>) {
              const address = token.attributes?.address
              if (typeof address === 'string') {
                names.set(address, { name: text(token.attributes?.name), image: image(token.attributes?.image_url) })
              }
            }
            return names
          },
        },
      )
    } catch {
      return null
    }
  }

  async trending(): Promise<MarketResult<{ coins: MarketItem[]; solana: MarketItem[] }>> {
    const [trending, pools, mints, stables, equities] = await Promise.all([
      this.cg.get<{ coins?: Array<{ item?: Record<string, unknown> }> }>(
        '/search/trending',
        {},
        TTL.trendingCoins,
        COINGECKO,
      ),
      this.cg.get<TrendingPools>(
        '/onchain/networks/solana/trending_pools',
        { duration: '24h', include: 'base_token' },
        TTL.trendingPools,
        ONCHAIN,
      ),
      this.coinMints(),
      this.stablecoins(),
      this.equitiesOrNone(),
    ])
    const stocks = new Map((equities?.list ?? []).map((equity) => [equity.mint, equity]))
    const coins = (trending.data.coins ?? []).flatMap(({ item }): MarketItem[] => {
      if (!item || typeof item.id !== 'string') return []
      const data = (item.data ?? {}) as Record<string, unknown>
      const mint = mints.data.byId.get(item.id) ?? null
      const stock = mint ? stocks.get(mint) : undefined
      return [
        {
          kind: stock ? 'stock' : 'coin',
          id: item.id,
          symbol: text(item.symbol, 24).toUpperCase(),
          name: text(item.name),
          image: image(item.large) ?? image(item.small) ?? image(item.thumb),
          mint,
          price: num(data.price),
          change24h: num((data.price_change_percentage_24h as Record<string, unknown> | undefined)?.usd),
          marketCap: cap(money(data.market_cap)),
          volume24h: money(data.total_volume),
          rank: num(item.market_cap_rank),
          stock: stock ? { ticker: stock.ticker, provider: stock.provider } : null,
        },
      ]
    })
    const tokens = new Map(
      (pools.data.included ?? [])
        .filter((entry) => entry.type === 'token' && typeof entry.attributes?.address === 'string')
        .map((entry) => [entry.id, entry.attributes ?? {}]),
    )
    const skip = new Set([WSOL_MINT, USDC_MINT, USDT_MINT])
    const seen = new Set<string>()
    const solana: MarketItem[] = []
    for (const pool of pools.data.data ?? []) {
      const token = tokens.get(pool.relationships?.base_token?.data?.id ?? '')
      const mint = token?.address
      if (typeof mint !== 'string' || skip.has(mint) || seen.has(mint)) continue
      const coinId = mints.data.byMint.get(mint)
      if (coinId && stables.data.has(coinId)) continue
      seen.add(mint)
      const stock = stocks.get(mint)
      const attributes = pool.attributes ?? {}
      solana.push({
        kind: stock ? 'stock' : coinId ? 'coin' : 'token',
        id: stock ? mint : (coinId ?? mint),
        symbol: text(token?.symbol, 24),
        name: text(token?.name),
        image: image(token?.image_url),
        mint,
        price: num(attributes.base_token_price_usd),
        change24h: num((attributes.price_change_percentage as Record<string, unknown> | undefined)?.h24),
        marketCap: cap(attributes.market_cap_usd),
        volume24h: num((attributes.volume_usd as Record<string, unknown> | undefined)?.h24),
        rank: null,
        stock: stock ? { ticker: stock.ticker, provider: stock.provider } : null,
      })
    }
    return combine({ coins, solana }, [trending, pools, mints, stables], ONCHAIN)
  }

  async search(query: string): Promise<MarketResult<{ query: string; items: MarketItem[] }>> {
    const [mints, equities] = await Promise.all([this.coinMints(), this.equitiesOrNone()])
    const stocks = new Map((equities?.list ?? []).map((equity) => [equity.mint, equity]))
    if (isSolanaAddress(query)) return this.searchMint(query, mints, stocks)
    const found = await this.cg.get<{ coins?: Array<{ id?: unknown }> }>(
      '/search',
      { query: query.toLowerCase() },
      TTL.search,
      COINGECKO,
    )
    const ids = (found.data.coins ?? [])
      .map((coin) => coin.id)
      .filter((id): id is string => typeof id === 'string' && PATTERNS.COIN_ID.test(id))
      .slice(0, 20)
    const rows = ids.length ? await this.markets({ ids: [...ids].sort().join(',') }) : null
    const byId = new Map((rows?.data ?? []).map((row) => [row.id, row]))
    const coins = ids.flatMap((id) => {
      const row = byId.get(id)
      return row ? [this.coinItem(row, mints.data, stocks)] : []
    })
    const prefix = query.toUpperCase()
    const basePrefix = prefix.length > 2 && prefix.endsWith('X') ? prefix.slice(0, -1) : null
    const tickers = (equities?.list ?? []).filter(
      (equity) =>
        equity.ticker.startsWith(prefix) ||
        (basePrefix !== null && equity.ticker === basePrefix && equity.provider === 'xstocks'),
    )
    let stockMatches: MarketItem[] = []
    if (tickers.length) {
      const all = await this.stockItems()
      const wanted = new Set(tickers.map((equity) => equity.mint))
      stockMatches = all.data.filter((item) => item.mint && wanted.has(item.mint)).slice(0, 10)
    }
    const shown = new Set(coins.map((item) => item.mint))
    const items = [...coins, ...stockMatches.filter((item) => !shown.has(item.mint))]
    const parts = [found, mints, ...(rows ? [rows] : [])]
    return combine({ query, items }, parts, stockMatches.length ? ONCHAIN : COINGECKO)
  }

  private async searchMint(
    mint: string,
    mints: MarketResult<CoinMints>,
    stocks: Map<string, Equity>,
  ): Promise<MarketResult<{ query: string; items: MarketItem[] }>> {
    let token: MarketResult<{ data?: { attributes?: Record<string, unknown> } }>
    try {
      token = await this.cg.get(`/onchain/networks/solana/tokens/${mint}`, {}, TTL.search, ONCHAIN)
    } catch (error) {
      if (error instanceof HttpError && error.code === 'no_data') {
        return combine({ query: mint, items: [] }, [mints], ONCHAIN)
      }
      throw error
    }
    const attributes = token.data.data?.attributes ?? {}
    const stock = stocks.get(mint)
    const coinId = mints.data.byMint.get(mint)
    const item: MarketItem = {
      kind: stock ? 'stock' : coinId ? 'coin' : 'token',
      id: stock ? mint : (coinId ?? mint),
      symbol: stock?.ticker ?? text(attributes.symbol, 24),
      name: text(attributes.name),
      image: image(attributes.image_url),
      mint,
      price: num(attributes.price_usd),
      change24h: null,
      marketCap: cap(attributes.market_cap_usd),
      volume24h: num((attributes.volume_usd as Record<string, unknown> | undefined)?.h24),
      rank: null,
      stock: stock ? { ticker: stock.ticker, provider: stock.provider } : null,
    }
    return combine({ query: mint, items: [item] }, [token, mints], ONCHAIN)
  }

  coin(id: string): Promise<MarketResult<CoinPage>> {
    return this.cg.get(
      `/coins/${id}`,
      {
        community_data: 'false',
        developer_data: 'false',
        localization: 'false',
        market_data: 'true',
        sparkline: 'false',
        tickers: 'false',
      },
      TTL.coin,
      COINGECKO,
      { name: 'page', transform: (raw) => coinPage(raw) },
    )
  }

  coinChart(id: string, days: CoinChartDays): Promise<MarketResult<CoinChart>> {
    return this.cg.get(`/coins/${id}/market_chart`, { days, vs_currency: 'usd' }, COIN_CHART_TTL[days], COINGECKO, {
      name: 'chart',
      transform: (raw) => {
        const chart = (raw ?? {}) as Record<string, unknown>
        return {
          days,
          prices: points(chart.prices),
          volumes: points(chart.total_volumes),
          marketCaps: points(chart.market_caps),
        }
      },
    })
  }

  /** Candles of a coin, oldest first: [close time ms, open, high, low, close] in US dollars. */
  coinOhlc(id: string, days: CoinOhlcDays): Promise<MarketResult<CoinOhlc>> {
    return this.cg.get(`/coins/${id}/ohlc`, { days, vs_currency: 'usd' }, COIN_CHART_TTL[days], COINGECKO, {
      name: 'ohlc',
      transform: (raw) => {
        const candles = (Array.isArray(raw) ? raw : [])
          .map((row) => (Array.isArray(row) ? row.slice(0, 5).map(num) : []))
          .filter((row): row is number[] => row.length === 5 && row.every((value) => value !== null))
          .sort((a, b) => (a[0] ?? 0) - (b[0] ?? 0))
        return { days, candles }
      },
    })
  }

  /** Candles of a token, oldest first: [unix seconds, open, high, low, close, volume in US dollars]. */
  async tokenChart(mint: string, range: TokenChartRange): Promise<MarketResult<TokenChart>> {
    const { timeframe, aggregate, limit, ttl, pages = 1, spanSeconds } = TOKEN_CHART[range]
    const page = (before: number | null) =>
      this.cg.get(
        `/onchain/networks/solana/tokens/${mint}/ohlcv/${timeframe}`,
        {
          aggregate,
          currency: 'usd',
          // A minute without trades comes as the last close with no volume: the line stays flat
          // there instead of drawing a smooth slope through time nobody traded.
          include_empty_intervals: 'true',
          limit,
          ...(before === null ? {} : { before_timestamp: String(before) }),
        },
        ttl,
        ONCHAIN,
        { name: 'candles', transform: candlesOf },
      )
    const first = await page(null)
    let candles = first.data
    let asOf = first.asOf
    let stale = first.stale === true
    for (let more = 1; more < pages; more += 1) {
      const oldest = candles[0]?.[0]
      if (oldest === undefined) break
      let older: MarketResult<number[][]>
      try {
        older = await page(oldest - 1)
      } catch (error) {
        // The token's history ended before this page: what came so far is all there is.
        if (error instanceof HttpError && error.code === 'no_data') break
        throw error
      }
      const earlier = older.data.filter((candle) => (candle[0] ?? Infinity) < oldest)
      if (earlier.length === 0) break
      candles = [...earlier, ...candles]
      if (Date.parse(older.asOf) < Date.parse(asOf)) asOf = older.asOf
      stale ||= older.stale === true
    }
    const newest = candles.at(-1)?.[0]
    if (spanSeconds !== undefined && newest !== undefined) {
      candles = candles.filter((candle) => (candle[0] ?? 0) > newest - spanSeconds)
    }
    return {
      ...first,
      asOf,
      data: { range, candles },
      ...(stale ? { stale: true as const } : {}),
    }
  }
}

interface OnchainPrices {
  data?: {
    attributes?: {
      token_prices?: Record<string, unknown>
      market_cap_usd?: Record<string, unknown>
      h24_volume_usd?: Record<string, unknown>
      h24_price_change_percentage?: Record<string, unknown>
    }
  }
}

interface TrendingPools {
  data?: Array<{
    attributes?: Record<string, unknown>
    relationships?: { base_token?: { data?: { id?: string } } }
  }>
  included?: Array<{ id: string; type?: string; attributes?: Record<string, unknown> }>
}

function mergePrices(parts: OnchainPrices[]) {
  const price = new Map<string, number>()
  const change = new Map<string, number>()
  const marketCap = new Map<string, number>()
  const volume = new Map<string, number>()
  const fill = (into: Map<string, number>, from: Record<string, unknown> | undefined, positive = false) => {
    for (const [mint, value] of Object.entries(from ?? {})) {
      const number = num(value)
      if (number !== null && (!positive || number > 0)) into.set(mint, number)
    }
  }
  for (const part of parts) {
    const attributes = part.data?.attributes
    fill(price, attributes?.token_prices)
    fill(change, attributes?.h24_price_change_percentage)
    fill(marketCap, attributes?.market_cap_usd, true)
    fill(volume, attributes?.h24_volume_usd)
  }
  return { price, change, marketCap, volume }
}

function points(value: unknown): Array<[number, number]> {
  if (!Array.isArray(value)) return []
  return value.flatMap((point): Array<[number, number]> => {
    const time = Array.isArray(point) ? num(point[0]) : null
    const amount = Array.isArray(point) ? num(point[1]) : null
    return time !== null && amount !== null ? [[time, amount]] : []
  })
}

export interface CoinChart {
  days: CoinChartDays
  prices: Array<[number, number]>
  volumes: Array<[number, number]>
  marketCaps: Array<[number, number]>
}

/** The provider's candle list, whole rows only, oldest first. */
function candlesOf(raw: unknown): number[][] {
  const list = (raw as { data?: { attributes?: { ohlcv_list?: unknown } } })?.data?.attributes?.ohlcv_list
  return (Array.isArray(list) ? list : [])
    .map((row) => (Array.isArray(row) ? row.slice(0, 6).map(num) : []))
    .filter((row): row is number[] => row.length === 6 && row.every((value) => value !== null))
    .sort((a, b) => (a[0] ?? 0) - (b[0] ?? 0))
}

export interface CoinOhlc {
  days: CoinOhlcDays
  candles: number[][]
}

export interface TokenChart {
  range: TokenChartRange
  candles: number[][]
}

export type Money = Record<'usd' | 'eur' | 'uah', number | null>

export interface CoinPage {
  id: string
  symbol: string
  name: string
  image: string | null
  mint: string | null
  rank: number | null
  categories: string[]
  description: string | null
  homepage: string | null
  price: Money
  marketCap: Money
  fdv: Money
  volume24h: Money
  high24h: Money
  low24h: Money
  change: Record<'1h' | '24h' | '7d' | '30d' | '1y', number | null>
  supply: { circulating: number | null; total: number | null; max: number | null }
  ath: { usd: number | null; date: string | null }
  atl: { usd: number | null; date: string | null }
  lastUpdated: string | null
}

function moneyOf(value: unknown): Money {
  const record = (value ?? {}) as Record<string, unknown>
  return { usd: num(record.usd), eur: num(record.eur), uah: num(record.uah) }
}

function coinPage(raw: unknown): CoinPage {
  const coin = (raw ?? {}) as Record<string, unknown>
  const market = (coin.market_data ?? {}) as Record<string, unknown>
  const id = text(coin.id, 64)
  const platforms = (coin.platforms ?? {}) as Record<string, unknown>
  const solana = platforms.solana
  const images = (coin.image ?? {}) as Record<string, unknown>
  const links = (coin.links ?? {}) as Record<string, unknown>
  const homepage = Array.isArray(links.homepage)
    ? links.homepage.find((url) => typeof url === 'string' && url.startsWith('https://'))
    : null
  const usd = (value: unknown) => num((value as Record<string, unknown> | undefined)?.usd)
  const date = (value: unknown) => {
    const iso = (value as Record<string, unknown> | undefined)?.usd
    return typeof iso === 'string' ? iso : null
  }
  return {
    id,
    symbol: text(coin.symbol, 24).toUpperCase(),
    name: text(coin.name),
    image: image(images.large) ?? image(images.small),
    mint: id === 'solana' ? WSOL_MINT : typeof solana === 'string' && isSolanaAddress(solana) ? solana : null,
    rank: num(coin.market_cap_rank),
    categories: (Array.isArray(coin.categories) ? coin.categories : [])
      .filter((category): category is string => typeof category === 'string')
      .slice(0, 12),
    description: plainDescription((coin.description as Record<string, unknown> | undefined)?.en),
    homepage: typeof homepage === 'string' ? homepage : null,
    price: moneyOf(market.current_price),
    marketCap: moneyOf(market.market_cap),
    fdv: moneyOf(market.fully_diluted_valuation),
    volume24h: moneyOf(market.total_volume),
    high24h: moneyOf(market.high_24h),
    low24h: moneyOf(market.low_24h),
    change: {
      '1h': usd(market.price_change_percentage_1h_in_currency),
      '24h': num(market.price_change_percentage_24h),
      '7d': num(market.price_change_percentage_7d),
      '30d': num(market.price_change_percentage_30d),
      '1y': num(market.price_change_percentage_1y),
    },
    supply: {
      circulating: num(market.circulating_supply),
      total: num(market.total_supply),
      max: num(market.max_supply),
    },
    ath: { usd: usd(market.ath), date: date(market.ath_date) },
    atl: { usd: usd(market.atl), date: date(market.atl_date) },
    lastUpdated: typeof market.last_updated === 'string' ? market.last_updated : null,
  }
}
