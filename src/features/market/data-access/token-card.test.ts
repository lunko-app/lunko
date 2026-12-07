import { describe, expect, it, jest } from '@jest/globals'
import { toTokenCard } from './token-card'

// The app config needs the Expo manifest; these tests only read data shapes.
jest.mock('@/core/config', () => ({ EDGE_URL: 'http://edge.test', MARKET_EDGE_URL: 'http://edge.test' }))

const MINT = 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263'
// Made-up pool addresses in the provider's format.
const POOL_A = 'Poo1AaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaA'
const POOL_B = 'Poo1BbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbB'
const attribution = [
  { text: 'Data provided by CoinGecko', url: 'https://www.coingecko.com/en/api' },
  { text: 'On-chain data provided by GeckoTerminal', url: 'https://www.geckoterminal.com' },
]

// Trimmed from Lunko Edge answers on 06.12 (field names exactly as the provider sends them).
const token = {
  asOf: '2026-12-06T02:02:50.562Z',
  attribution,
  data: {
    data: {
      attributes: {
        market_cap_usd: '155311686.06847',
        name: 'Bonk',
        price_usd: '0.000001765020591',
        symbol: 'Bonk',
        total_reserve_in_usd: '1280079.3954889403730181936162678746818567562086483326406422215876854666795',
        volume_usd: { h24: '645789.09589378' },
      },
    },
    included: [
      {
        attributes: {
          address: POOL_A,
          name: 'Bonk / USDC',
          pool_created_at: '2025-01-01T00:00:00Z',
          reserve_in_usd: '90000',
          transactions: { h24: { buys: 100, sells: 90 } },
          volume_usd: { h24: '20000' },
        },
        relationships: { dex: { data: { id: 'raydium' } } },
        type: 'pool',
      },
      {
        attributes: {
          address: POOL_B,
          name: 'Bonk / SOL',
          pool_created_at: '2026-05-01T00:00:04Z',
          price_change_percentage: { h24: '7.01' },
          reserve_in_usd: '176119.6292',
          transactions: { h24: { buys: 7400, sells: 9133 } },
          volume_usd: { h24: '317080.036134842' },
        },
        relationships: { dex: { data: { id: 'orca' } } },
        type: 'pool',
      },
    ],
  },
}
const info = {
  asOf: '2026-12-06T02:02:51.000Z',
  attribution,
  data: {
    data: {
      attributes: {
        developer_address: 'Dev1111111111111111111111111111111111111111',
        developer_holding_percentage: '2.5',
        freeze_authority: 'no',
        gt_score: 75.58441558441558,
        holders: {
          count: 1015134,
          distribution_percentage: { '11_20': '9.767', '21_40': '11.3588', rest: '38.093', top_10: '40.7812' },
        },
        is_honeypot: 'unknown',
        mint_authority: 'no',
      },
    },
  },
}

describe('Living Card data', () => {
  it('reads the provider fields and keeps missing data as null', () => {
    const card = toTokenCard(MINT, token, info)
    expect(card).toMatchObject({
      asOf: '2026-12-06T02:02:50.562Z',
      developerSharePercent: 2.5,
      freezeAuthority: 'renounced',
      honeypot: null,
      mintAuthority: 'renounced',
      name: 'Bonk',
    })
    expect(card.liquidityUsd).toBeCloseTo(1_280_079.39, 1)
    expect(card.holders).toEqual({ count: 1015134, rest: 38.093, top10: 40.7812, top11to20: 9.767, top21to40: 11.3588 })
    expect(card.attribution.map((line) => line.text)).toEqual([
      'Data provided by CoinGecko',
      'On-chain data provided by GeckoTerminal',
    ])
  })

  it('orders pools by liquidity, largest first, and keeps their addresses for lock data', () => {
    const card = toTokenCard(MINT, token, info)
    expect(card.pools.map((pool) => [pool.name, pool.dex, pool.address])).toEqual([
      ['Bonk / SOL', 'orca', POOL_B],
      ['Bonk / USDC', 'raydium', POOL_A],
    ])
  })

  it('reads a young token without holder, issuer or developer data as null, never zero', () => {
    const young = {
      ...info,
      data: {
        data: {
          attributes: {
            developer_address: null,
            developer_holding_percentage: null,
            freeze_authority: null,
            gt_score: 31.2,
            holders: { count: null, distribution_percentage: null, last_updated: null },
            is_honeypot: 'unknown',
            mint_authority: null,
          },
        },
      },
    }
    const card = toTokenCard(MINT, token, young)
    expect(card).toMatchObject({
      developerSharePercent: null,
      freezeAuthority: null,
      honeypot: null,
      mintAuthority: null,
    })
    expect(card.holders).toEqual({ count: null, rest: null, top10: null, top11to20: null, top21to40: null })
  })

  it('reads a flagged honeypot and an active freeze right', () => {
    const flagged = {
      ...info,
      data: { data: { attributes: { ...info.data.data.attributes, freeze_authority: 'Fr11', is_honeypot: true } } },
    }
    expect(toTokenCard(MINT, token, flagged)).toMatchObject({ freezeAuthority: 'active', honeypot: 'yes' })
  })
})
