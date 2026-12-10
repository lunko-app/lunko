import { describe, expect, it, jest } from '@jest/globals'
import {
  candlesAvailable,
  chartRanges,
  coinSeries,
  fullChartsAt,
  parseCandles,
  parseCoinPage,
  parseGlobalChange,
  parseMarketItem,
  parseMarketList,
  parseTrending,
  tokenSeries,
} from './market-screen'

jest.mock('@/core/config', () => ({ EDGE_URL: 'http://edge.test', MARKET_EDGE_URL: 'http://edge.test' }))

const ATTRIBUTION = [{ text: 'Data provided by CoinGecko', url: 'https://www.coingecko.com/en/api' }]
const answer = (data: unknown, extra: Record<string, unknown> = {}) => ({
  asOf: '2026-12-07T10:00:00.000Z',
  attribution: ATTRIBUTION,
  data,
  ...extra,
})

const SOL = {
  change24h: 7.97,
  id: 'solana',
  image: 'https://example.test/sol.png',
  kind: 'coin',
  marketCap: 36253420108,
  mint: 'So11111111111111111111111111111111111111112',
  name: 'Solana',
  price: 61.12,
  rank: 7,
  stock: null,
  symbol: 'SOL',
  volume24h: 4548253450,
}

describe('market screen answers', () => {
  it('keeps unknown numbers null and drops items without a name or symbol', () => {
    expect(parseMarketItem({ ...SOL, marketCap: null, price: 'x' })).toMatchObject({ marketCap: null, price: null })
    expect(parseMarketItem({ ...SOL, symbol: '' })).toBeNull()
    expect(parseMarketItem({ ...SOL, kind: 'future' })).toBeNull()
  })

  it('reads a section with its as-of time, staleness and attribution', () => {
    const list = parseMarketList(
      answer({ items: [SOL, { kind: 'coin' }], total: 205 }, { stale: true }),
      'crypto',
      'cap',
    )
    expect(list.data.items).toHaveLength(1)
    expect(list.data.total).toBe(205)
    expect(list.stale).toBe(true)
    expect(list.attribution).toEqual(ATTRIBUTION)
  })

  it('reads a tokenized stock with its ticker and provider', () => {
    const stock = parseMarketItem({
      ...SOL,
      id: 'Xsc9',
      kind: 'stock',
      mint: 'Xsc9',
      stock: { provider: 'xstocks', ticker: 'NVDA' },
      symbol: 'NVDA',
    })
    expect(stock?.stock).toEqual({ provider: 'xstocks', ticker: 'NVDA' })
  })

  it('reads trending coins and Solana tokens', () => {
    const trending = parseTrending(answer({ coins: [SOL], solana: [{ ...SOL, id: 'mint', kind: 'token' }] }))
    expect(trending.data.coins).toHaveLength(1)
    expect(trending.data.solana[0]?.kind).toBe('token')
  })

  it('reads a coin page in dollars and hryvnias', () => {
    const page = parseCoinPage(
      answer({
        change: { '1h': 0.1, '24h': 7.9, '30d': null, '7d': -3 },
        id: 'solana',
        marketCap: { usd: 36e9 },
        name: 'Solana',
        price: { uah: 2500, usd: 61.12 },
        supply: { circulating: 5.9e8, max: null, total: 6e8 },
        symbol: 'SOL',
      }),
    )
    expect(page?.data).toMatchObject({ marketCap: 36e9, priceUah: 2500, priceUsd: 61.12, volume24h: null })
    expect(page?.data.change['30d']).toBeNull()
    expect(page?.data.supply.max).toBeNull()
  })

  it('reads a coin chart: price, market cap, and volume as one bar a day', () => {
    const HOUR = 3_600_000
    const end = Date.UTC(2026, 11, 10, 14, 5)
    // Hourly points over three days, the provider's 24-hour volume at each.
    const hours = Array.from({ length: 73 }, (_, index) => end - (72 - index) * HOUR)
    const chart = answer({
      marketCaps: hours.map((at) => [at, 36e9]),
      prices: [...hours].reverse().map((at, index) => [at, 60 + index]),
      volumes: hours.map((at) => [
        at,
        at === end ? 3e9 : at === end - 24 * HOUR ? 2e9 : at === end - 48 * HOUR ? 1e9 : 5e9,
      ]),
    })
    const week = coinSeries(chart, '7d')
    expect(week.prices[0]).toEqual([hours[0], 132])
    expect(week.prices.at(-1)).toEqual([end, 60])
    expect(week.caps).toHaveLength(73)
    expect(week.volumes).toEqual([
      [end - 72 * HOUR, 5e9],
      [end - 48 * HOUR, 1e9],
      [end - 24 * HOUR, 2e9],
      [end, 3e9],
    ])
    expect(week.candles).toBeNull()
    // An hour is the tail of the day; a day or an hour of a coin has no volume bars.
    const hour = coinSeries(chart, '1h')
    expect(hour.prices.map(([at]) => at)).toEqual([end - HOUR, end])
    expect(hour.volumes).toEqual([])
    expect(coinSeries(chart, '1d').volumes).toEqual([])
  })

  it('reads daily volume without counting the newest part-day twice', () => {
    const DAY = 86_400_000
    const midnight = Date.UTC(2026, 11, 10)
    const chart = answer({
      prices: [],
      volumes: [
        [midnight - 2 * DAY, 1],
        [midnight - DAY, 2],
        [midnight, 3],
        [midnight + 14 * 3_600_000, 9],
      ],
    })
    expect(coinSeries(chart, '1y').volumes).toEqual([
      [midnight - 2 * DAY, 1],
      [midnight - DAY, 2],
      [midnight, 3],
    ])
    expect(coinSeries(chart, 'max').volumes).toHaveLength(3)
  })

  it('reads token candles: the close is the line, each candle a volume bar, oldest first', () => {
    const series = tokenSeries(
      answer({
        candles: [
          [20, 1.5, 2, 1, 1.8, 300],
          [10, 1, 2, 0.5, 1.5, 100],
          [30, 'x', 2, 1, 1.8, 5],
        ],
      }),
    )
    expect(series.prices).toEqual([
      [10_000, 1.5],
      [20_000, 1.8],
    ])
    expect(series.volumes).toEqual([
      [10_000, 100],
      [20_000, 300],
    ])
    expect(series.candles).toEqual([
      { at: 10_000, close: 1.5, high: 2, low: 0.5, open: 1 },
      { at: 20_000, close: 1.8, high: 2, low: 1, open: 1.5 },
    ])
    expect(series.caps).toEqual([])
  })

  it('reads coin candles in milliseconds, whole rows only', () => {
    expect(
      parseCandles(
        answer({
          candles: [
            [2000, 1, 3, 0.5, 2],
            [1000, 1, 2, 0.5, 1],
            [3000, 1, null, 0.5, 1],
          ],
        }),
        'ms',
      ),
    ).toEqual([
      { at: 1000, close: 1, high: 2, low: 0.5, open: 1 },
      { at: 2000, close: 2, high: 3, low: 0.5, open: 1 },
    ])
  })

  it('offers only the charts an older Edge can draw, and everything when it cannot tell', () => {
    // Edge v0.3.7 is the first with coin candles and with a token's hour and whole history.
    expect(fullChartsAt('0.3.6')).toBe(false)
    expect(fullChartsAt('0.2.9')).toBe(false)
    expect(fullChartsAt('0.3.7')).toBe(true)
    expect(fullChartsAt('0.3.10')).toBe(true)
    expect(fullChartsAt('1.0.0')).toBe(true)
    expect(fullChartsAt(null)).toBe(true)
    expect(fullChartsAt('next')).toBe(true)

    const coin = { id: 'solana', kind: 'coin' as const, mint: SOL.mint }
    const token = { kind: 'token' as const, mint: 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN' }
    expect(chartRanges(token, false)).toEqual(['1d', '7d', '30d', '1y'])
    expect(chartRanges(token, true)).toEqual(['1h', '1d', '7d', '30d', '1y', 'max'])
    // A coin's line comes from a route every Edge has: all six ranges.
    expect(chartRanges(coin, false)).toEqual(['1h', '1d', '7d', '30d', '1y', 'max'])
    // A token's candles are its line's own answer; a coin's need the newer Edge.
    expect(candlesAvailable(token, '1d', false)).toBe(true)
    expect(candlesAvailable(coin, '1d', false)).toBe(false)
    expect(candlesAvailable(coin, '1d', true)).toBe(true)
    expect(candlesAvailable({ ...coin, mint: null }, '1h', true)).toBe(false)
  })

  it('reads the change of the world market cap', () => {
    expect(parseGlobalChange(answer({ data: { market_cap_change_percentage_24h_usd: 3.29 } })).data).toBe(3.29)
    expect(parseGlobalChange(answer({ data: {} })).data).toBeNull()
  })
})
