import { useQuery } from '@tanstack/react-query'

import {
  arrayOf,
  type Attribution,
  type EdgeAnswer,
  getEdge,
  numberOf,
  objectOf,
  textOf,
} from '@/features/market/data-access/market-edge'
import { type MarketWeather, marketWeather } from '@/features/market/util/market-weather'

// The Market screen and asset pages read Lunko Edge only (contract: server/edge/README.md,
// "Market"). Every answer keeps its "as of" and attribution lines; unknown numbers stay null.

export type MarketSection = 'crypto' | 'memes' | 'rwa' | 'stocks'
export type MarketSort = 'cap' | 'volume' | 'gainers' | 'losers'
export type MarketKind = 'coin' | 'token' | 'stock'

export const MARKET_SECTIONS: readonly MarketSection[] = ['crypto', 'memes', 'rwa', 'stocks']

export interface MarketItem {
  kind: MarketKind
  /** CoinGecko coin id for a coin; the mint for a token or a stock. */
  id: string
  symbol: string
  name: string
  image: string | null
  /** The Solana mint to buy or sell; null when the asset can be shown but not traded. */
  mint: string | null
  price: number | null
  change24h: number | null
  marketCap: number | null
  volume24h: number | null
  rank: number | null
  stock: { ticker: string; provider: string } | null
}

export interface Sourced<T> {
  data: T
  asOf: string
  stale: boolean
  attribution: Attribution[]
}

export interface MarketList {
  section: MarketSection
  sort: MarketSort
  total: number
  items: MarketItem[]
}

export interface Trending {
  coins: MarketItem[]
  solana: MarketItem[]
}

export interface CoinPage {
  id: string
  symbol: string
  name: string
  image: string | null
  mint: string | null
  rank: number | null
  description: string | null
  homepage: string | null
  priceUsd: number | null
  priceUah: number | null
  marketCap: number | null
  fdv: number | null
  volume24h: number | null
  high24h: number | null
  low24h: number | null
  change: { '1h': number | null; '24h': number | null; '7d': number | null; '30d': number | null; '1y': number | null }
  supply: { circulating: number | null; total: number | null; max: number | null }
}

/** Points of a price line, oldest first: [time in ms, price in US dollars]. */
export type PricePoint = [number, number]

const KINDS: readonly MarketKind[] = ['coin', 'token', 'stock']

function sourced<T>(answer: EdgeAnswer, data: T): Sourced<T> {
  const raw = answer as EdgeAnswer & { stale?: unknown }
  return {
    asOf: answer.asOf,
    attribution: arrayOf(answer.attribution) as Attribution[],
    data,
    stale: raw.stale === true,
  }
}

/** One market item; anything without an id, a symbol or a name is dropped rather than guessed. */
export function parseMarketItem(value: unknown): MarketItem | null {
  const raw = objectOf(value)
  const kind = KINDS.find((candidate) => candidate === raw.kind)
  const id = textOf(raw.id)
  const symbol = textOf(raw.symbol)
  const name = textOf(raw.name) ?? symbol
  if (!kind || !id || !symbol || !name) return null
  const stock = objectOf(raw.stock)
  const ticker = textOf(stock.ticker)
  const provider = textOf(stock.provider)
  return {
    change24h: numberOf(raw.change24h),
    id,
    image: textOf(raw.image),
    kind,
    marketCap: numberOf(raw.marketCap),
    mint: textOf(raw.mint),
    name,
    price: numberOf(raw.price),
    rank: numberOf(raw.rank),
    stock: ticker && provider ? { provider, ticker } : null,
    symbol,
    volume24h: numberOf(raw.volume24h),
  }
}

function parseItems(value: unknown): MarketItem[] {
  return arrayOf(value)
    .map(parseMarketItem)
    .filter((item): item is MarketItem => item !== null)
}

export function parseMarketList(answer: EdgeAnswer, section: MarketSection, sort: MarketSort): Sourced<MarketList> {
  const data = objectOf(answer.data)
  const items = parseItems(data.items)
  return sourced(answer, { items, section, sort, total: numberOf(data.total) ?? items.length })
}

export function parseTrending(answer: EdgeAnswer): Sourced<Trending> {
  const data = objectOf(answer.data)
  return sourced(answer, { coins: parseItems(data.coins), solana: parseItems(data.solana) })
}

export function parseSearch(answer: EdgeAnswer): Sourced<MarketItem[]> {
  return sourced(answer, parseItems(objectOf(answer.data).items))
}

export function parseCoinPage(answer: EdgeAnswer): Sourced<CoinPage> | null {
  const data = objectOf(answer.data)
  const id = textOf(data.id)
  const symbol = textOf(data.symbol)
  const name = textOf(data.name) ?? symbol
  if (!id || !symbol || !name) return null
  const usd = (field: unknown) => numberOf(objectOf(field).usd)
  const change = objectOf(data.change)
  const supply = objectOf(data.supply)
  return sourced(answer, {
    change: {
      '1h': numberOf(change['1h']),
      '1y': numberOf(change['1y']),
      '24h': numberOf(change['24h']),
      '30d': numberOf(change['30d']),
      '7d': numberOf(change['7d']),
    },
    description: textOf(data.description),
    fdv: usd(data.fdv),
    high24h: usd(data.high24h),
    homepage: textOf(data.homepage),
    id,
    image: textOf(data.image),
    low24h: usd(data.low24h),
    marketCap: usd(data.marketCap),
    mint: textOf(data.mint),
    name,
    priceUah: numberOf(objectOf(data.price).uah),
    priceUsd: usd(data.price),
    rank: numberOf(data.rank),
    supply: {
      circulating: numberOf(supply.circulating),
      max: numberOf(supply.max),
      total: numberOf(supply.total),
    },
    symbol,
    volume24h: usd(data.volume24h),
  })
}

/** Price points of a coin chart (`prices`) or token candles (close price), oldest first. */
export function parsePricePoints(answer: EdgeAnswer): PricePoint[] {
  const data = objectOf(answer.data)
  const points: PricePoint[] = []
  if (Array.isArray(data.prices)) {
    for (const entry of data.prices) {
      const pair = arrayOf(entry)
      const time = numberOf(pair[0])
      const price = numberOf(pair[1])
      if (time !== null && price !== null) points.push([time, price])
    }
  } else {
    for (const entry of arrayOf(data.candles)) {
      const candle = arrayOf(entry)
      const time = numberOf(candle[0])
      const close = numberOf(candle[4])
      if (time !== null && close !== null) points.push([time * 1000, close])
    }
  }
  return points.sort((a, b) => a[0] - b[0])
}

/** The change of the world's market cap over 24 hours, the input of the market colour (L-02). */
export function parseGlobalChange(answer: EdgeAnswer): Sourced<number | null> {
  const outer = objectOf(answer.data)
  const data = objectOf(outer.data ?? outer)
  return sourced(answer, numberOf(data.market_cap_change_percentage_24h_usd))
}

const FIVE_MINUTES = 5 * 60_000

export function useMarketList(section: MarketSection, sort: MarketSort, enabled = true) {
  return useQuery({
    enabled,
    queryFn: async ({ signal }) =>
      parseMarketList(await getEdge(`/market/list?section=${section}&sort=${sort}&page=1`, signal), section, sort),
    queryKey: ['market-list', section, sort],
    staleTime: FIVE_MINUTES,
  })
}

export function useTrending(enabled = true) {
  return useQuery({
    enabled,
    queryFn: async ({ signal }) => parseTrending(await getEdge('/market/trending', signal)),
    queryKey: ['market-trending'],
    staleTime: FIVE_MINUTES,
  })
}

export function useMarketSearch(query: string) {
  const q = query.trim()
  return useQuery({
    enabled: q.length >= 2,
    queryFn: async ({ signal }) => parseSearch(await getEdge(`/market/search?q=${encodeURIComponent(q)}`, signal)),
    queryKey: ['market-search', q.toLowerCase()],
    staleTime: 10 * 60_000,
  })
}

export function useCoinPage(id: string | null) {
  return useQuery({
    enabled: id !== null,
    queryFn: async ({ signal }) => parseCoinPage(await getEdge(`/market/coin/${encodeURIComponent(id ?? '')}`, signal)),
    queryKey: ['market-coin', id],
    staleTime: 2 * 60_000,
  })
}

export type ChartRange = '1d' | '7d' | '30d' | '1y'
export const CHART_RANGES: readonly ChartRange[] = ['1d', '7d', '30d', '1y']
const COIN_DAYS: Record<ChartRange, string> = { '1d': '1', '1y': '365', '30d': '30', '7d': '7' }

/** A coin's chart by its CoinGecko id, or a token's chart from its pools by its mint. */
export function usePriceChart(
  asset: { kind: 'coin'; id: string } | { kind: 'token'; mint: string },
  range: ChartRange,
) {
  const path =
    asset.kind === 'coin'
      ? `/market/coin/${encodeURIComponent(asset.id)}/chart?days=${COIN_DAYS[range]}`
      : `/market/token/solana/${asset.mint}/chart?range=${range}`
  return useQuery({
    queryFn: async ({ signal }) => {
      const answer = await getEdge(path, signal)
      return sourced(answer, parsePricePoints(answer))
    },
    queryKey: ['market-chart', path],
    staleTime: range === '1d' ? FIVE_MINUTES : 15 * 60_000,
  })
}

export interface MarketMood {
  /** The 24 h change of the world market cap, percent. */
  change: number
  weather: MarketWeather
}

/** The weather shown last: a boundary is crossed only with the margin (LIVING_COLORS, hysteresis). */
let shownWeather: MarketWeather | null = null

/** The market colour (L-02): the 24 h change of the world market cap and its weather. */
export function useMarketWeather() {
  return useQuery({
    queryFn: async ({ signal }): Promise<Sourced<MarketMood | null>> => {
      const answer = parseGlobalChange(await getEdge('/market/global', signal))
      if (answer.data === null) return { ...answer, data: null }
      shownWeather = marketWeather(answer.data, shownWeather)
      return { ...answer, data: { change: answer.data, weather: shownWeather } }
    },
    queryKey: ['market-weather'],
    refetchInterval: FIVE_MINUTES,
    staleTime: FIVE_MINUTES,
  })
}
