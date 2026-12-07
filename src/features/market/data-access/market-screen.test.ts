import { describe, expect, it, jest } from '@jest/globals'
import {
  parseCoinPage,
  parseGlobalChange,
  parseMarketItem,
  parseMarketList,
  parsePricePoints,
  parseTrending,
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

  it('reads a coin chart and token candles as price points, oldest first', () => {
    expect(
      parsePricePoints(
        answer({
          prices: [
            [2000, 2],
            [1000, 1],
          ],
        }),
      ),
    ).toEqual([
      [1000, 1],
      [2000, 2],
    ])
    expect(parsePricePoints(answer({ candles: [[10, 1, 2, 0.5, 1.5, 100]] }))).toEqual([[10_000, 1.5]])
  })

  it('reads the change of the world market cap', () => {
    expect(parseGlobalChange(answer({ data: { market_cap_change_percentage_24h_usd: 3.29 } })).data).toBe(3.29)
    expect(parseGlobalChange(answer({ data: {} })).data).toBeNull()
  })
})
