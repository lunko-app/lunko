import { describe, expect, it, jest } from '@jest/globals'

import type { EdgeAnswer } from '@/features/market/data-access/market-edge'
import type { TokenPool } from '@/features/market/data-access/token-card'
import {
  fallbackPoolTrades,
  HEAVY_SELL_SHARE_PERCENT,
  isHeavySellPressure,
  toPoolTrades,
} from '@/features/market/data-access/pool-trades'

jest.mock('@/core/config', () => ({ EDGE_URL: 'http://edge.test', MARKET_EDGE_URL: 'http://edge.test' }))

const SKR = 'SKRbvo6Gf7GondiT3BbTfuRDPqLWei4j2Qy2NPGZhW3'
const POOL = 'Poo1AaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaA'

const ATTRIBUTION = [
  { text: 'Data provided by CoinGecko', url: 'https://www.coingecko.com/' },
  { text: 'On-chain data provided by GeckoTerminal', url: 'https://www.geckoterminal.com/' },
]

describe('pool trades & sell-pressure parser (T-223)', () => {
  it('parses recent pool trade buy/sell volume shares and flags heavy selling at >= 65%', () => {
    const answer: EdgeAnswer = {
      asOf: '2026-12-11T10:00:00.000Z',
      attribution: ATTRIBUTION,
      data: {
        buySharePercent: 24,
        buyVolumeUsd: 12_000,
        buys: 40,
        newestAt: '2026-12-11T09:59:00Z',
        oldestAt: '2026-12-11T08:10:00Z',
        pool: POOL,
        sellSharePercent: 76,
        sellVolumeUsd: 38_000,
        sells: 115,
        token: SKR,
        tradeCount: 155,
      },
    }

    const trades = toPoolTrades(answer)
    expect(trades).toEqual({
      asOf: '2026-12-11T10:00:00.000Z',
      attribution: ATTRIBUTION,
      buySharePercent: 24,
      buyVolumeUsd: 12_000,
      buys: 40,
      pool: POOL,
      sellSharePercent: 76,
      sellVolumeUsd: 38_000,
      sells: 115,
      token: SKR,
      tradeCount: 155,
      volumeBased: true,
    })
    expect(HEAVY_SELL_SHARE_PERCENT).toBe(65)
    expect(isHeavySellPressure(trades)).toBe(true)
  })

  it('does not flag balanced trade flow and returns null when there are zero trades', () => {
    const balanced = toPoolTrades({
      asOf: '2026-12-11T10:00:00.000Z',
      attribution: ATTRIBUTION,
      data: {
        buySharePercent: 62,
        buyVolumeUsd: 62_000,
        buys: 90,
        pool: POOL,
        sellSharePercent: 38,
        sellVolumeUsd: 38_000,
        sells: 55,
        token: SKR,
        tradeCount: 145,
      },
    })
    expect(isHeavySellPressure(balanced)).toBe(false)

    const empty = toPoolTrades({
      asOf: '2026-12-11T10:00:00.000Z',
      attribution: ATTRIBUTION,
      data: {
        buySharePercent: null,
        buyVolumeUsd: 0,
        buys: 0,
        pool: POOL,
        sellSharePercent: null,
        sellVolumeUsd: 0,
        sells: 0,
        token: SKR,
        tradeCount: 0,
      },
    })
    expect(empty).toBeNull()
  })

  it('derives graceful count-based buy/sell shares from pool 24h counts when /trades is unavailable', () => {
    const pool: TokenPool = {
      address: POOL,
      buys24h: 620,
      createdAt: '2026-05-01T00:00:00Z',
      dex: 'raydium',
      liquidityUsd: 4_300_000,
      money: { symbol: 'USDC', usd: 2_150_000 },
      name: 'SKR / USDC',
      sells24h: 380,
      volume24hUsd: 1_800_000,
    }
    const fallback = fallbackPoolTrades(pool, SKR, '2026-12-11T10:00:00.000Z', ATTRIBUTION)
    expect(fallback).toMatchObject({
      buySharePercent: 62,
      buyVolumeUsd: null,
      buys: 620,
      sellSharePercent: 38,
      sellVolumeUsd: null,
      sells: 380,
      tradeCount: 1000,
      volumeBased: false,
    })
  })
})
