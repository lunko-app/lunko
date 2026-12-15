import { afterEach, describe, expect, it, jest } from '@jest/globals'
import { riskSignals } from '@/features/market/util/risk-signals'

import {
  fetchTokenCard,
  HISTORY_GRACE_MS,
  holdersSeenBy,
  isCrediblePool,
  POOL_LIMIT,
  toTokenCard,
  within,
} from './token-card'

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
  it("puts the holder list on the card, a holder at one of the card's pools as a pool", () => {
    const holders = {
      asOf: '2026-12-06T02:10:00.000Z',
      attribution: [],
      data: {
        data: {
          attributes: {
            holders: [
              { address: POOL_A, label: null, percentage: '30.3', rank: 1 },
              { address: 'Wa11et2xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx', label: null, percentage: '9.2', rank: 2 },
            ],
          },
        },
      },
    }
    expect(toTokenCard(MINT, token, info).holderList).toBeNull()
    expect(toTokenCard(MINT, token, info, null, holders).holderList).toEqual({
      asOf: '2026-12-06T02:10:00.000Z',
      holders: [
        { label: { kind: 'pool' }, rank: 1, role: 'pool', sharePercent: 30.3 },
        { label: { kind: 'wallet' }, rank: 2, role: null, sharePercent: 9.2 },
      ],
    })
  })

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

  it('reads GT Score by parts, leaving out the part the provider does not explain', () => {
    // BONK on 08.12; `creation` is left out, since token age no longer counts in the score.
    const parts = {
      ...info,
      data: {
        data: {
          attributes: {
            ...info.data.data.attributes,
            gt_score_details: { creation: 100, holders: 68.75, info: 100, pool: 62.857, transaction: 80 },
          },
        },
      },
    }
    expect(toTokenCard(MINT, token, parts).gtScoreParts).toEqual({
      holders: 68.75,
      info: 100,
      pool: 62.857,
      transaction: 80,
    })
    const some = {
      ...info,
      data: { data: { attributes: { ...info.data.data.attributes, gt_score_details: { creation: 0, pool: 54.286 } } } },
    }
    expect(toTokenCard(MINT, token, some).gtScoreParts).toEqual({
      holders: null,
      info: null,
      pool: 54.286,
      transaction: null,
    })
    const onlyCreation = {
      ...info,
      data: { data: { attributes: { ...info.data.data.attributes, gt_score_details: { creation: 100 } } } },
    }
    expect(toTokenCard(MINT, token, onlyCreation).gtScoreParts).toBeNull()
    expect(toTokenCard(MINT, token, info).gtScoreParts).toBeNull()
  })

  it('keeps names free of any language: the symbol for a missing name, a pair for a missing pool name', () => {
    const attributes = { ...token.data.data.attributes, name: null }
    const pools = [
      { ...token.data.included[0], attributes: { ...token.data.included[0].attributes, name: null } },
      {
        ...token.data.included[1],
        attributes: { ...token.data.included[1].attributes, name: null },
        relationships: {
          ...token.data.included[1].relationships,
          base_token: { data: { id: 'solana_So11111111111111111111111111111111111111112' } },
        },
      },
    ]
    const nameless = { ...token, data: { data: { attributes }, included: pools } }
    const card = toTokenCard(MINT, nameless, info)
    expect(card.name).toBe('Bonk')
    // No side known reads as the token first; a known second side puts it second.
    expect(card.pools.map((pool) => pool.name)).toEqual(['… / Bonk', 'Bonk / …'])
    const bare = { ...token, data: { data: { attributes: { ...attributes, symbol: null } }, included: pools } }
    const bareCard = toTokenCard(MINT, bare, info)
    expect([bareCard.name, bareCard.symbol]).toEqual(['', ''])
    expect(bareCard.pools.map((pool) => pool.name)).toEqual(['…', '…'])
  })

  it('reads a flagged honeypot and an active freeze right', () => {
    const flagged = {
      ...info,
      data: { data: { attributes: { ...info.data.data.attributes, freeze_authority: 'Fr11', is_honeypot: true } } },
    }
    expect(toTokenCard(MINT, token, flagged)).toMatchObject({ freezeAuthority: 'active', honeypot: 'yes' })
  })
})

const USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v'
const poolOf = (name: string, reserve: string, base: string, change: string, created = '2026-12-05T05:48:22Z') => ({
  attributes: {
    address: `Poo1${name.replace(/\W/g, '')}`.padEnd(44, 'x'),
    name,
    pool_created_at: created,
    price_change_percentage: { h24: change },
    reserve_in_usd: reserve,
    transactions: { h24: { buys: 10, sells: 10 } },
    volume_usd: { h24: '1000' },
  },
  relationships: {
    base_token: { data: { id: `solana_${base}` } },
    dex: { data: { id: 'raydium-clmm' } },
    quote_token: { data: { id: `solana_${USDC}` } },
  },
  type: 'pool',
})
// Shaped like Lunko Edge's USDC answer on 08.12: its "largest pools" were priced off fake tokens.
const usdc = {
  ...token,
  data: {
    data: {
      attributes: { name: 'USD Coin', price_usd: '1.0022', symbol: 'USDC', total_reserve_in_usd: '294408672.1' },
    },
    included: [
      poolOf('MONERO / USDC', '5933393911', 'HmQttuEy8HNbh1111111111111111111111111111111', '0.06'),
      poolOf('STELLAR / USDC', '1223294358', 'XLMkQjRExzes71111111111111111111111111111111', '-0.18'),
      poolOf('USDC / SOL', '412000000', USDC, '0.02', '2024-01-01T00:00:00Z'),
    ],
  },
}

describe('pools whose figures cannot be right', () => {
  it('leaves out a pool worth more than 2.5 times the token’s own liquidity in all pools', () => {
    const card = toTokenCard(USDC, usdc, info)
    expect(POOL_LIMIT).toBe(2.5)
    expect(card.pools.map((pool) => pool.name)).toEqual(['USDC / SOL'])
    expect(card.liquidityUsd).toBeCloseTo(294_408_672.1, 1)
  })

  it('keeps every pool when the total is unknown, and a fair pool at the limit', () => {
    const fair = {
      address: null,
      buys24h: null,
      createdAt: null,
      dex: null,
      money: null,
      name: 'A / SOL',
      sells24h: null,
      volume24hUsd: null,
    }
    expect(isCrediblePool({ ...fair, liquidityUsd: 250 }, 100)).toBe(true)
    expect(isCrediblePool({ ...fair, liquidityUsd: 250.01 }, 100)).toBe(false)
    expect(isCrediblePool({ ...fair, liquidityUsd: 5_000 }, null)).toBe(true)
    expect(isCrediblePool({ ...fair, liquidityUsd: null }, 100)).toBe(true)
    expect(isCrediblePool({ ...fair, liquidityUsd: 5_000 }, 0)).toBe(true)
  })

  it("takes the day's price change from a pool where the token is the first token", () => {
    // Before, USDC showed the fake MONERO's change from the provider's first pool.
    expect(toTokenCard(USDC, usdc, info).change24hPercent).toBe(0.02)
    const onlyOthers = { ...usdc, data: { ...usdc.data, included: usdc.data.included.slice(0, 2) } }
    expect(toTokenCard(USDC, onlyOthers, info).change24hPercent).toBeNull()
  })
})

describe('holder history as a sign of age', () => {
  const history = (points: unknown[]) => ({
    asOf: '2026-12-08T07:08:08.435Z',
    attribution,
    data: { data: { attributes: { token_holders_list: points } } },
  })

  it('gives the end of the first week with holders, since a weekly point is dated by its first day', () => {
    // Seen 08.12: a token first seen on Sunday 06.12 had its weekly point dated Monday 30.11.
    const answer = history([
      ['2026-12-07T00:00:00.000Z', 4563],
      ['2026-11-30T00:00:00.000Z', 1757],
    ])
    expect(holdersSeenBy(answer)).toBe('2026-12-07T00:00:00.000Z')
    expect(toTokenCard(MINT, token, info, answer).holdersSeenBy).toBe('2026-12-07T00:00:00.000Z')
  })

  it('skips points without holders or time and says null without history', () => {
    expect(
      holdersSeenBy(
        history([
          ['2024-10-07T00:00:00.000Z', 0],
          ['bad', 5],
          ['2025-01-06T00:00:00.000Z', '12'],
        ]),
      ),
    ).toBe('2025-01-13T00:00:00.000Z')
    expect(holdersSeenBy(history([]))).toBeNull()
    expect(holdersSeenBy({ asOf: '2026-12-08T07:08:08.435Z', attribution, data: { data: [] } })).toBeNull()
    expect(holdersSeenBy(null)).toBeNull()
    expect(toTokenCard(MINT, token, info).holdersSeenBy).toBeNull()
  })
})

describe('fetching a card', () => {
  const realFetch = global.fetch
  afterEach(() => {
    global.fetch = realFetch
    jest.useRealTimers()
  })

  it('reads the card through Edge and still answers when holder history and the holder list fail', async () => {
    const answers: Record<string, unknown> = {
      [`http://edge.test/market/token/solana/${MINT}`]: token,
      [`http://edge.test/market/token/solana/${MINT}/info`]: info,
    }
    const fetchMock = jest.fn(async (url: string) =>
      url in answers
        ? { json: async () => answers[url], ok: true, status: 200 }
        : { json: async () => ({ error: 'upstream' }), ok: false, status: 502 },
    )
    global.fetch = fetchMock as unknown as typeof fetch
    const card = await fetchTokenCard(MINT)
    expect(card).toMatchObject({ holderList: null, holdersSeenBy: null, name: 'Bonk' })
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
      `http://edge.test/market/token/solana/${MINT}/holders-chart?days=max`,
      `http://edge.test/market/token/solana/${MINT}`,
      `http://edge.test/market/token/solana/${MINT}/info`,
      `http://edge.test/market/token/solana/${MINT}/pools`,
      `http://edge.test/market/token/solana/${MINT}/holders`,
    ])
  })

  it('gives a value in time, and null for a failure or after the wait', async () => {
    await expect(within(Promise.resolve(5), 10)).resolves.toBe(5)
    await expect(within(Promise.reject(new Error('beta')), 10)).resolves.toBeNull()
    jest.useFakeTimers()
    const late = within(new Promise<number>(() => undefined), HISTORY_GRACE_MS)
    jest.advanceTimersByTime(HISTORY_GRACE_MS)
    await expect(late).resolves.toBeNull()
    expect(HISTORY_GRACE_MS).toBe(1_500)
  })
})

describe('money against the token', () => {
  const SOL = 'So11111111111111111111111111111111111111112'
  const WIF = 'EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm'
  const MONERO = 'HmQttuEy8HNbhtyf6dGNHSMN43hdwsEQUMgGwGcBx9Mm'
  // Pools with their composition, trimmed from the provider's answers on 08.12.
  const pool = (name: string, reserve: string, base: string, quote: string, baseUsd: string, quoteUsd: string) => ({
    attributes: {
      address: `Poo1${name.replace(/\W/g, '')}${reserve.slice(0, 6)}`.padEnd(44, 'x'),
      base_token_liquidity_usd: baseUsd,
      name,
      pool_created_at: '2025-01-01T00:00:00Z',
      quote_token_liquidity_usd: quoteUsd,
      reserve_in_usd: reserve,
    },
    relationships: {
      base_token: { data: { id: `solana_${base}` } },
      dex: { data: { id: 'raydium' } },
      quote_token: { data: { id: `solana_${quote}` } },
    },
    type: 'pool',
  })
  const answer = (total: string, included: unknown[]) => ({
    ...token,
    data: { data: { attributes: { name: 'T', symbol: 'T', total_reserve_in_usd: total } }, included },
  })

  it('counts SOL, USDC and USDT on the other side of each pool, by mint', () => {
    const wif = answer('2401549.95', [
      pool('$WIF / SOL', '3412672.6483', WIF, SOL, '1704164.93', '1708507.72'),
      pool('$WIF / SOL', '87671.4827', WIF, SOL, '66755.90', '20915.58'),
      // A meme token paired against WIF: WIF is its second side, and the other side is not money.
      pool('chuchu / $WIF', '2440.6276', '7ECckUN8GYCqhk3ukWpR3Xisj5YaiTGQDKfqecnWpump', WIF, '2440.63', '0.00'),
    ])
    const card = toTokenCard(WIF, wif, info)
    expect(card.pairedLiquidity?.pools).toBe(2)
    expect(card.pairedLiquidity?.usd).toBeCloseTo(1_729_423.3, 1)
    // Each pool keeps its own money side, so the total is never less than any of its pools.
    expect(card.pools.map((item) => item.money)).toEqual([
      { symbol: 'SOL', usd: 1_708_507.72 },
      { symbol: 'SOL', usd: 20_915.58 },
      null,
    ])
    for (const item of card.pools) expect(card.pairedLiquidity?.usd ?? 0).toBeGreaterThanOrEqual(item.money?.usd ?? 0)
  })

  it('does not count a fake token’s inflated side', () => {
    // The fake MONERO's pool showed $5.92B of reserve, of which $7,080 was USDC.
    const monero = answer('28422.03', [
      pool('MONERO / USDC', '5915870520.5128', MONERO, USDC, '5915863440.32', '7080.19'),
    ])
    const card = toTokenCard(MONERO, monero, info)
    expect(card.pairedLiquidity).toEqual({ pools: 1, usd: 7080.19 })
    expect(card.liquidityUsd).toBeCloseTo(28_422.03, 2)
  })

  it('finds no money when the largest pools are against fake tokens', () => {
    // USDC and SOL on 08.12: their three "largest pools" were all against fake tokens.
    const usdcAnswer = answer('293880727.32', [
      pool('MONERO / USDC', '5913051091.4949', MONERO, USDC, '5913044014.68', '7076.82'),
      pool(
        'STELLAR / USDC',
        '1221146242.0279',
        'XLMkQjRExzes72gux9tGfDuNCmAuu6HWkFqdt5ZeFx8',
        USDC,
        '1221136291.46',
        '9950.57',
      ),
    ])
    expect(toTokenCard(USDC, usdcAnswer, info).pairedLiquidity).toEqual({ pools: 0, usd: 0 })
    const solAnswer = answer('16052040862.87', [
      pool(
        'MONERO / SOL',
        '1887411956.7127',
        '2HeAfXbSTiEhbW4ENtScdwYonXzf1CMt3NJQv4ZVtUg7',
        SOL,
        '1887233628.60',
        '178328.11',
      ),
    ])
    expect(toTokenCard(SOL, solAnswer, info).pairedLiquidity).toEqual({ pools: 0, usd: 0 })
  })

  it('takes money by mint, never by symbol', () => {
    const fakeUsdc = 'FakeUsdc11111111111111111111111111111111111'
    const fake = answer('5000', [pool('T / USDC', '900000', MINT, fakeUsdc, '450000', '450000')])
    expect(toTokenCard(MINT, fake, info).pairedLiquidity).toEqual({ pools: 0, usd: 0 })
  })

  it('says null without the pools’ composition, and the rules read it as little data', () => {
    const card = toTokenCard(MINT, token, info)
    expect(card.pairedLiquidity).toBeNull()
    expect(card.pools.every((item) => item.money === null)).toBe(true)
    // The token's own side ($1.28M here) is never taken instead.
    expect(card.liquidityUsd).toBeGreaterThan(1_000_000)
    expect(riskSignals(card).find((signal) => signal.id === 'liquidity')).toMatchObject({
      level: 'caution',
      missing: true,
    })
  })

  // USDC and SOL on 08.12: the three "largest pools" were against fake tokens, so the card also asks
  // for the busiest pools and their composition. Figures from the live answers.
  describe('the busiest pools', () => {
    const realFetch = global.fetch
    afterEach(() => {
      global.fetch = realFetch
    })
    const SOL_USDC_ORCA = 'Czfq3xZZDmsdGdUyrNLtRhGc47cXcZtLG4crryfu44zE'
    const SOL_USDC_METEORA = '5rCf1DM8LjKTw4YqhnoLcngyZYeNnQqztScTogYHAS6'
    const USDT_USDC = '23XoPQqGw9WMsLoqTu8HMzJLD6RnXsufbKyWPLJywsCT'
    const SOL_USDC_RAYDIUM = '3ucNos4NbumPLZNWztqGHNFFgkHeRMBQAVemeeomsUxv'
    const USDT = 'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB'
    const MEME = '7ECckUN8GYCqhk3ukWpR3Xisj5YaiTGQDKfqecnWpump'
    const at = (address: string, item: ReturnType<typeof pool>) => ({
      ...item,
      attributes: { ...item.attributes, address },
    })
    /** A pool as the list sorted by volume gives it: no composition. */
    const listed = (address: string, item: ReturnType<typeof pool>) => ({
      ...item,
      attributes: {
        address,
        name: item.attributes.name,
        pool_created_at: item.attributes.pool_created_at,
        reserve_in_usd: item.attributes.reserve_in_usd,
      },
    })
    const orca = pool('SOL / USDC', '14293380.99', SOL, USDC, '12030476.84', '2262904.16')
    const meteora = pool('SOL / USDC', '3487277.55', SOL, USDC, '2091351.31', '1395926.24')
    const stable = pool('USDT / USDC', '1104416.36', USDT, USDC, '919285.79', '185130.57')
    const raydium = pool('SOL / USDC', '5076029.17', SOL, USDC, '4051464.45', '1024564.72')
    const meme = pool('chuchu / SOL', '12.50', MEME, SOL, '6.25', '6.25')
    const fakeUsdc = answer('293880727.32', [
      pool('MONERO / USDC', '5913051091.4949', MONERO, USDC, '5913044014.68', '7076.82'),
    ])
    const fakeSol = answer('16052040862.87', [
      pool(
        'MONERO / SOL',
        '1887411956.7127',
        '2HeAfXbSTiEhbW4ENtScdwYonXzf1CMt3NJQv4ZVtUg7',
        SOL,
        '1887233628.60',
        '178328.11',
      ),
    ])
    const serve = (answers: Record<string, unknown>) => {
      const fetchMock = jest.fn(async (url: string) =>
        url in answers
          ? { json: async () => answers[url], ok: true, status: 200 }
          : { json: async () => ({ error: 'upstream' }), ok: false, status: 502 },
      )
      global.fetch = fetchMock as unknown as typeof fetch
      return fetchMock
    }
    // Native SOL's own signals leave its pools out (they trade wrapped SOL): the pool rules are read on the same
    // card under another mint.
    const poolRules = (card: Awaited<ReturnType<typeof fetchTokenCard>>) =>
      riskSignals({ ...card, mint: 'PoolRu1es1111111111111111111111111111111111' })
    const liquidityLevel = (card: Awaited<ReturnType<typeof fetchTokenCard>>) =>
      poolRules(card).find((signal) => signal.id === 'liquidity')?.level

    it('reads USDC as OK: SOL and USDT against it in its busiest pools', async () => {
      const busiest = [SOL_USDC_ORCA, SOL_USDC_METEORA, USDT_USDC, SOL_USDC_RAYDIUM]
      const fetchMock = serve({
        [`http://edge.test/market/token/solana/${USDC}`]: fakeUsdc,
        [`http://edge.test/market/token/solana/${USDC}/info`]: info,
        [`http://edge.test/market/token/solana/${USDC}/pools`]: {
          ...token,
          data: {
            data: [
              listed(SOL_USDC_ORCA, orca),
              listed(SOL_USDC_METEORA, meteora),
              // Against a token that is not money: not asked for.
              listed(
                'MoneroPoo1xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx',
                fakeUsdc.data.included[0] as ReturnType<typeof pool>,
              ),
              listed(USDT_USDC, stable),
              listed(SOL_USDC_RAYDIUM, raydium),
            ],
          },
        },
        [`http://edge.test/market/pools/solana/multi?addresses=${busiest.join(',')}`]: {
          ...token,
          data: {
            data: [
              at(SOL_USDC_ORCA, orca),
              at(SOL_USDC_METEORA, meteora),
              at(USDT_USDC, stable),
              at(SOL_USDC_RAYDIUM, raydium),
            ],
          },
        },
      })
      const card = await fetchTokenCard(USDC)
      expect(card.pairedLiquidity?.pools).toBe(4)
      expect(card.pairedLiquidity?.usd).toBeCloseTo(12_030_476.84 + 2_091_351.31 + 919_285.79 + 4_051_464.45, 2)
      expect(liquidityLevel(card)).toBe('ok')
      expect(fetchMock.mock.calls.map(([url]) => url).at(-1)).toBe(
        `http://edge.test/market/pools/solana/multi?addresses=${busiest.join(',')}`,
      )
    })

    it('reads SOL as OK: USDC against it in its busiest pools, a meme pool left out', async () => {
      const busiest = [SOL_USDC_ORCA, SOL_USDC_METEORA, SOL_USDC_RAYDIUM]
      serve({
        [`http://edge.test/market/token/solana/${SOL}`]: fakeSol,
        [`http://edge.test/market/token/solana/${SOL}/info`]: info,
        [`http://edge.test/market/token/solana/${SOL}/pools`]: {
          ...token,
          data: {
            data: [
              listed(SOL_USDC_ORCA, orca),
              listed(SOL_USDC_METEORA, meteora),
              listed('MemePoo1xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx', meme),
              listed(SOL_USDC_RAYDIUM, raydium),
            ],
          },
        },
        [`http://edge.test/market/pools/solana/multi?addresses=${busiest.join(',')}`]: {
          ...token,
          data: { data: [at(SOL_USDC_ORCA, orca), at(SOL_USDC_METEORA, meteora), at(SOL_USDC_RAYDIUM, raydium)] },
        },
      })
      const card = await fetchTokenCard(SOL)
      expect(card.pairedLiquidity?.pools).toBe(3)
      expect(card.pairedLiquidity?.usd).toBeCloseTo(2_262_904.16 + 1_395_926.24 + 1_024_564.72, 2)
      expect(liquidityLevel(card)).toBe('ok')
      // The details list the pools with the most money, not the fake MONERO / SOL one.
      expect(card.pools.map((item) => [item.address, item.money?.symbol])).toEqual([
        [SOL_USDC_ORCA, 'USDC'],
        [SOL_USDC_METEORA, 'USDC'],
        [SOL_USDC_RAYDIUM, 'USDC'],
      ])
    })

    it('dates SOL by its money pools, not by a fake pool made days before', async () => {
      // Seen live on 08.12 before holder history arrived: "Token age 2+ days" for SOL.
      const recent = fakeSol.data.included[0] as ReturnType<typeof pool>
      const young = answer('16052040862.87', [
        { ...recent, attributes: { ...recent.attributes, pool_created_at: '2026-12-05T00:00:00Z' } },
      ])
      serve({
        [`http://edge.test/market/token/solana/${SOL}`]: young,
        [`http://edge.test/market/token/solana/${SOL}/info`]: info,
        [`http://edge.test/market/token/solana/${SOL}/pools`]: {
          ...token,
          data: { data: [listed(SOL_USDC_ORCA, orca)] },
        },
        [`http://edge.test/market/pools/solana/multi?addresses=${SOL_USDC_ORCA}`]: {
          ...token,
          data: { data: [at(SOL_USDC_ORCA, orca)] },
        },
      })
      const ageLevel = (card: Awaited<ReturnType<typeof fetchTokenCard>>) =>
        poolRules(card).find((signal) => signal.id === 'age')?.level
      expect(ageLevel(toTokenCard(SOL, young, info))).toBe('caution')
      expect(ageLevel(await fetchTokenCard(SOL))).toBe('ok')
    })

    it('does not let one small real pool among the largest hide the busiest ones', async () => {
      const SOL_USDC_SMALL = '8sKQHfjNhvmAw94PhfvfMcytmqW6jmxvwieYyzXCCPu'
      const small = at(SOL_USDC_SMALL, pool('SOL / USDC', '117810.12', SOL, USDC, '58905.06', '58905.06'))
      const largest = answer('16052040862.87', [...fakeSol.data.included, small])
      const busiest = [SOL_USDC_ORCA, SOL_USDC_METEORA, SOL_USDC_RAYDIUM, SOL_USDC_SMALL]
      serve({
        [`http://edge.test/market/token/solana/${SOL}`]: largest,
        [`http://edge.test/market/token/solana/${SOL}/info`]: info,
        [`http://edge.test/market/token/solana/${SOL}/pools`]: {
          ...token,
          data: {
            data: [
              listed(SOL_USDC_ORCA, orca),
              listed(SOL_USDC_METEORA, meteora),
              listed(SOL_USDC_RAYDIUM, raydium),
              listed(SOL_USDC_SMALL, small),
            ],
          },
        },
        [`http://edge.test/market/pools/solana/multi?addresses=${busiest.join(',')}`]: {
          ...token,
          data: {
            data: [at(SOL_USDC_ORCA, orca), at(SOL_USDC_METEORA, meteora), at(SOL_USDC_RAYDIUM, raydium), small],
          },
        },
      })
      // The largest pools alone would give $58.9K; the same small pool is counted once.
      expect(toTokenCard(SOL, largest, info).pairedLiquidity).toEqual({ pools: 1, usd: 58_905.06 })
      const card = await fetchTokenCard(SOL)
      expect(card.pairedLiquidity?.pools).toBe(4)
      expect(card.pairedLiquidity?.usd).toBeCloseTo(2_262_904.16 + 1_395_926.24 + 1_024_564.72 + 58_905.06, 2)
    })

    it('keeps "little data", never a danger, when the busiest pools cannot be read', async () => {
      serve({
        [`http://edge.test/market/token/solana/${USDC}`]: fakeUsdc,
        [`http://edge.test/market/token/solana/${USDC}/info`]: info,
      })
      const card = await fetchTokenCard(USDC)
      expect(card.pairedLiquidity).toEqual({ pools: 0, usd: 0 })
      expect(card.pools).toEqual(toTokenCard(USDC, fakeUsdc, info).pools)
      const liquidity = riskSignals(card).find((signal) => signal.id === 'liquidity')
      expect(liquidity).toMatchObject({ level: 'caution', missing: true })
    })

    it('keeps https token image URLs and drops missing.png placeholders', () => {
      const withLogo = {
        ...token,
        data: {
          ...token.data,
          data: {
            attributes: {
              ...token.data.data.attributes,
              image_url: 'https://assets.coingecko.com/coins/images/1/large/skr.png',
            },
          },
        },
      }
      const withPlaceholder = {
        ...token,
        data: {
          ...token.data,
          data: {
            attributes: {
              ...token.data.data.attributes,
              image_url: 'https://assets.coingecko.com/coins/images/missing_large.png',
            },
          },
        },
      }
      expect(toTokenCard(MINT, withLogo, info).imageUrl).toBe(
        'https://assets.coingecko.com/coins/images/1/large/skr.png',
      )
      expect(toTokenCard(MINT, withPlaceholder, info).imageUrl).toBeNull()
    })
  })
})
