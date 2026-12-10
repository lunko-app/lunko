import { useQuery } from '@tanstack/react-query'
import { useCallback } from 'react'

import {
  arrayOf,
  type Attribution,
  type EdgeAnswer,
  getEdge,
  getEdgeVersion,
  numberOf,
  objectOf,
  textOf,
} from '@/features/market/data-access/market-edge'
import { type MarketWeather, marketWeather } from '@/features/market/util/market-weather'
import { type Candle, dailyVolumes, lastHour } from '@/features/market/util/price-chart'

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

/** The chart's ranges (T-219): an hour is the tail of the day's series. */
export type ChartRange = '1h' | '1d' | '7d' | '30d' | '1y' | 'max'
export const CHART_RANGES: readonly ChartRange[] = ['1h', '1d', '7d', '30d', '1y', 'max']
/** What the chart draws: the price, the market cap (coins only) or the trading volume. */
export type ChartMetric = 'price' | 'cap' | 'volume'

const COIN_DAYS: Record<ChartRange, string> = { '1d': '1', '1h': '1', '1y': '365', '30d': '30', '7d': '7', max: 'max' }
const COIN_OHLC_DAYS: Record<Exclude<ChartRange, '1h'>, string> = {
  '1d': '1',
  '1y': '365',
  '30d': '30',
  '7d': '7',
  max: 'max',
}
/**
 * The days a coin's volume bars cover. The provider gives a coin's volume as the last 24 hours at
 * each point, so bars exist only a day at a time: an hour or a single day has no bars to draw.
 */
const COIN_VOLUME_DAYS: Partial<Record<ChartRange, number>> = { '1y': 365, '30d': 30, '7d': 7, max: Infinity }

export type ChartAsset = { kind: 'coin'; id: string; mint: string | null } | { kind: 'token'; mint: string }

/** The series of one range, oldest first, in US dollars. */
export interface ChartSeries {
  prices: PricePoint[]
  /** Market cap: coins only. */
  caps: PricePoint[]
  /** One bar each: a day for a coin, a candle for a token; empty where it cannot be told. */
  volumes: PricePoint[]
  /** A token's candles come with its series; a coin's are asked for apart (`useChartCandles`). */
  candles: Candle[] | null
}

function pairsOf(value: unknown): PricePoint[] {
  const points: PricePoint[] = []
  for (const entry of arrayOf(value)) {
    const pair = arrayOf(entry)
    const time = numberOf(pair[0])
    const amount = numberOf(pair[1])
    if (time !== null && amount !== null) points.push([time, amount])
  }
  return points.sort((a, b) => a[0] - b[0])
}

/** Candles from `data.candles`: [time, open, high, low, close, …]; a token's time is in seconds. */
export function parseCandles(answer: EdgeAnswer, time: 'ms' | 'seconds'): Candle[] {
  const candles: Candle[] = []
  for (const entry of arrayOf(objectOf(answer.data).candles)) {
    const [at, open, high, low, close] = arrayOf(entry).slice(0, 5).map(numberOf)
    if (at == null || open == null || high == null || low == null || close == null) continue
    candles.push({ at: time === 'seconds' ? at * 1000 : at, close, high, low, open })
  }
  return candles.sort((a, b) => a.at - b.at)
}

/** A coin's chart for a range: an hour keeps the last hour of the day; volume becomes day bars. */
export function coinSeries(answer: EdgeAnswer, range: ChartRange): ChartSeries {
  const data = objectOf(answer.data)
  const prices = pairsOf(data.prices)
  const caps = pairsOf(data.marketCaps)
  const days = COIN_VOLUME_DAYS[range]
  const rolling = pairsOf(data.volumes)
  return {
    candles: null,
    caps: range === '1h' ? lastHour(caps) : caps,
    prices: range === '1h' ? lastHour(prices) : prices,
    volumes: days === undefined ? [] : dailyVolumes(rolling, Number.isFinite(days) ? days : rolling.length),
  }
}

/** A token's candles: the close is the price line, each candle's volume is a bar. */
export function tokenSeries(answer: EdgeAnswer): ChartSeries {
  const candles = parseCandles(answer, 'seconds')
  // A bar only under a candle that was read: a broken row loses its volume with its candle.
  const kept = new Set(candles.map((candle) => candle.at))
  const volumes: PricePoint[] = []
  for (const entry of arrayOf(objectOf(answer.data).candles)) {
    const row = arrayOf(entry)
    const at = numberOf(row[0])
    const volume = numberOf(row[5])
    if (at !== null && volume !== null && kept.has(at * 1000)) volumes.push([at * 1000, volume])
  }
  return {
    candles,
    caps: [],
    prices: candles.map((candle) => [candle.at, candle.close]),
    volumes: volumes.sort((a, b) => a[0] - b[0]),
  }
}

function seriesPath(asset: ChartAsset, range: ChartRange): string {
  return asset.kind === 'coin'
    ? `/market/coin/${encodeURIComponent(asset.id)}/chart?days=${COIN_DAYS[range]}`
    : `/market/token/solana/${asset.mint}/chart?range=${range}`
}

function chartStale(range: ChartRange): number {
  return range === '1h' || range === '1d' ? FIVE_MINUTES : 15 * 60_000
}

/** The chart of a range: a coin by its CoinGecko id, a token from its pools by its mint. */
export function useChartSeries(asset: ChartAsset, range: ChartRange) {
  const path = seriesPath(asset, range)
  const kind = asset.kind
  // A stable reading keeps the series the same object between renders, so a finger redraws only.
  const select = useCallback(
    (answer: EdgeAnswer) => (kind === 'coin' ? coinSeries(answer, range) : tokenSeries(answer)),
    [kind, range],
  )
  return useQuery({
    queryFn: ({ signal }) => getEdge(path, signal),
    // An hour and a day of a coin share one answer: only the reading differs.
    queryKey: ['market-chart', path],
    select,
    staleTime: chartStale(range),
  })
}

/**
 * Where a coin's candles come from: the provider's coin candles from a day up; an hour of candles
 * only from the coin's Solana token by its mint, minute by minute; none without a mint.
 */
function coinCandlesPath(asset: ChartAsset & { kind: 'coin' }, range: ChartRange): string | null {
  if (range !== '1h') return `/market/coin/${encodeURIComponent(asset.id)}/ohlc?days=${COIN_OHLC_DAYS[range]}`
  return asset.mint ? `/market/token/solana/${asset.mint}/chart?range=1h` : null
}

/** The first Edge with coin candles and with a token's hour and whole history (server/edge v0.3.7). */
const FULL_CHARTS_EDGE = [0, 3, 7]

/**
 * Whether an Edge of this version draws every chart. A version it cannot read counts as yes: the
 * current Edge is the usual one, and a guess must not take ranges away from it.
 */
export function fullChartsAt(version: string | null): boolean {
  const parts = version?.split('.').map(Number) ?? []
  if (parts.length !== 3 || !parts.every(Number.isInteger)) return true
  const differs = parts.findIndex((part, index) => part !== FULL_CHARTS_EDGE[index])
  return differs === -1 || parts[differs] > FULL_CHARTS_EDGE[differs]
}

/**
 * Whether Edge draws every chart. An older one has no coin candles and no hour or whole history of a
 * token: the chart then offers what it has instead of a range that cannot load. Until Edge says,
 * and if it never does, the chart offers everything.
 */
export function useFullCharts(): boolean {
  const version = useQuery({
    queryFn: ({ signal }) => getEdgeVersion(signal),
    queryKey: ['market-edge-version'],
    retry: false,
    staleTime: 30 * 60_000,
  })
  return fullChartsAt(version.data ?? null)
}

/** The ranges the chart offers: a coin's line comes from a route every Edge has. */
export function chartRanges(asset: ChartAsset, full: boolean): readonly ChartRange[] {
  return full || asset.kind === 'coin'
    ? CHART_RANGES
    : CHART_RANGES.filter((range) => range !== '1h' && range !== 'max')
}

/** Whether the range can be drawn in candles: a token's are its line's own answer, a coin's need `full`. */
export function candlesAvailable(asset: ChartAsset, range: ChartRange, full: boolean): boolean {
  return asset.kind === 'token' || (full && coinCandlesPath(asset, range) !== null)
}

/** A coin's candles for a range, asked for only when they are shown. */
export function useChartCandles(asset: ChartAsset, range: ChartRange, enabled: boolean) {
  const path = asset.kind === 'coin' ? coinCandlesPath(asset, range) : null
  const select = useCallback(
    (answer: EdgeAnswer) =>
      path?.includes('/ohlc?') ? parseCandles(answer, 'ms') : (tokenSeries(answer).candles ?? []),
    [path],
  )
  return useQuery({
    enabled: enabled && path !== null,
    queryFn: ({ signal }) => getEdge(path ?? '', signal),
    queryKey: ['market-candles', path],
    select,
    staleTime: chartStale(range),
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
