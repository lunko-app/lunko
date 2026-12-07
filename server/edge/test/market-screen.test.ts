import assert from 'node:assert/strict'
import { after, before, describe, it } from 'node:test'

import { WSOL_MINT } from '../src/market.ts'
import {
  AAPL,
  attribution,
  CG_KEY,
  DFLOW_KEY,
  getJson,
  ISO,
  JUP,
  NEW_TOKEN,
  NVDA,
  startEdge,
  TSLA,
  UNKNOWN,
  type Edge,
} from './fake-providers.ts'

// The Market screen (P-15, P-17): sections, movers, trending, search, the asset page and its charts.

const COINGECKO = ['Data provided by CoinGecko']
const ONCHAIN = ['Data provided by CoinGecko', 'On-chain data provided by GeckoTerminal']
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const ids = (items: any[]) => items.map((item) => item.id)

describe('Lunko Edge · Market screen', () => {
  let edge: Edge

  before(async () => {
    edge = await startEdge()
  })
  after(() => edge.server.close())

  it('lists the crypto section by market cap: Solana assets only, no stablecoins, no stocks, no real-world assets', async () => {
    const { status, body } = await getJson(edge, '/market/list?section=crypto')
    assert.equal(status, 200)
    assert.deepEqual(
      { section: body.data.section, sort: body.data.sort, page: body.data.page, pageSize: body.data.pageSize },
      { section: 'crypto', sort: 'cap', page: 1, pageSize: 50 },
    )
    // The gold token is in the Solana category with the second largest cap, and in the RWA one.
    assert.deepEqual(ids(body.data.items), ['solana', 'jupiter-exchange-solana', 'thin-coin'])
    assert.equal(body.data.total, 3)
    assert.deepEqual(body.data.items[0], {
      kind: 'coin',
      id: 'solana',
      symbol: 'SOL',
      name: 'Solana',
      image: 'https://img.example/sol.png',
      mint: WSOL_MINT,
      price: 230,
      change24h: 2.5,
      marketCap: 120e9,
      volume24h: 4e9,
      rank: 5,
      stock: null,
    })
    assert.equal(body.data.items[1].mint, JUP)
    assert.equal(body.data.items[2].image, null, 'a placeholder picture is no picture')
    assert.deepEqual(attribution(body), COINGECKO)
    assert.match(body.asOf, ISO)
    assert.equal(body.cache, 'miss')

    const category = edge.calls.find((call) => call.url.includes('category=solana-ecosystem'))
    assert.ok(category)
    assert.equal(category.headers['x-cg-pro-api-key'], CG_KEY)
    assert.equal(category.headers['x-api-key'], undefined)

    // Another sort of the same section is built from the cache.
    const before = edge.calls.length
    const byVolume = await getJson(edge, '/market/list?section=crypto&sort=volume')
    assert.equal(edge.calls.length, before)
    assert.equal(byVolume.body.cache, 'hit')
    assert.deepEqual(ids(byVolume.body.data.items), ['solana', 'jupiter-exchange-solana', 'thin-coin'])
  })

  it('ranks movers by 24-hour change among markets with at least $100,000 of volume', async () => {
    const gainers = await getJson(edge, '/market/list?section=crypto&sort=gainers')
    assert.deepEqual(ids(gainers.body.data.items), ['solana', 'jupiter-exchange-solana'])
    const losers = await getJson(edge, '/market/list?section=crypto&sort=losers')
    assert.deepEqual(ids(losers.body.data.items), ['jupiter-exchange-solana', 'solana'])
    const memes = await getJson(edge, '/market/list?section=memes')
    assert.deepEqual(ids(memes.body.data.items), ['bonk'])
    // The RWA category also holds a tokenized stock and a stablecoin: both have places of their own.
    const rwa = await getJson(edge, '/market/list?section=rwa')
    assert.equal(rwa.status, 200)
    assert.deepEqual(ids(rwa.body.data.items), ['gold-token-test'])
    const page2 = await getJson(edge, '/market/list?section=crypto&page=2')
    assert.deepEqual(page2.body.data.items, [])
    assert.equal(page2.body.data.total, 3)
  })

  it('refuses unknown sections, sorts and pages', async () => {
    for (const query of [
      '',
      '?section=nft',
      '?section=Crypto',
      '?section=crypto&sort=hot',
      '?section=crypto&page=0',
      '?section=crypto&page=6',
      '?section=crypto&page=1.5',
    ]) {
      const { status, body } = await getJson(edge, `/market/list${query}`)
      assert.equal(status, 400, query)
      assert.equal(body.error, 'invalid_query')
    }
  })

  it('lists tokenized stocks with ticker and issuer, priced from CoinGecko or on-chain, never a made-up zero', async () => {
    const { status, body } = await getJson(edge, '/market/list?section=stocks')
    assert.equal(status, 200)
    assert.deepEqual(ids(body.data.items), [AAPL, TSLA, NVDA])
    const [apple, tesla, nvidia] = body.data.items
    assert.deepEqual(apple, {
      kind: 'stock',
      id: AAPL,
      symbol: 'AAPL',
      name: 'Apple xStock',
      image: 'https://img.example/aapl.png',
      mint: AAPL,
      price: 250,
      change24h: 1.1,
      marketCap: null,
      volume24h: 2e6,
      rank: null,
      stock: { ticker: 'AAPL', provider: 'xstocks' },
    })
    assert.deepEqual(
      [tesla.name, tesla.image, tesla.price, tesla.change24h, tesla.marketCap, tesla.volume24h],
      ['Tesla xStock', 'https://img.example/tsla.png', 410.5, -1.5, null, 350000],
    )
    assert.deepEqual(
      [nvidia.name, nvidia.price, nvidia.change24h, nvidia.volume24h, nvidia.stock],
      ['NVDA', null, null, null, { ticker: 'NVDA', provider: 'backpack' }],
    )
    assert.deepEqual(attribution(body), ONCHAIN)

    // Each provider key goes to its own provider only.
    for (const call of edge.calls) {
      if (call.host.endsWith('dflow.net')) {
        assert.equal(call.headers['x-api-key'], DFLOW_KEY)
        assert.equal(call.headers['x-cg-pro-api-key'], undefined)
      } else {
        assert.equal(call.headers['x-api-key'], undefined)
      }
    }
    const gainers = await getJson(edge, '/market/list?section=stocks&sort=gainers')
    assert.deepEqual(ids(gainers.body.data.items), [AAPL, TSLA])
  })

  it('shows trending coins and trending Solana tokens, without SOL, stablecoins or repeats', async () => {
    const { status, body } = await getJson(edge, '/market/trending')
    assert.equal(status, 200)
    assert.deepEqual(body.data.coins, [
      {
        kind: 'coin',
        id: 'bonk',
        symbol: 'BONK',
        name: 'Bonk',
        image: 'https://img.example/bonk.png',
        mint: body.data.coins[0].mint,
        price: 0.000021,
        change24h: 12.3,
        marketCap: 1.5e9,
        volume24h: 3e8,
        rank: 70,
        stock: null,
      },
    ])
    assert.ok(body.data.coins[0].mint)
    assert.deepEqual(
      body.data.solana.map((item: { kind: string; id: string }) => [item.kind, item.id]),
      [
        ['coin', 'jupiter-exchange-solana'],
        ['token', NEW_TOKEN],
      ],
    )
    const fresh = body.data.solana[1]
    assert.deepEqual(
      [fresh.mint, fresh.symbol, fresh.price, fresh.change24h, fresh.marketCap, fresh.volume24h, fresh.image],
      [NEW_TOKEN, 'NEW', 0.0042, 87.5, null, 1200000, null],
    )
    const pools = edge.calls.find((call) => call.path.endsWith('/trending_pools'))
    assert.ok(pools?.url.includes('include=base_token'))
    assert.deepEqual(attribution(body), ONCHAIN)
  })

  it('searches by name or ticker, and by mint', async () => {
    const byName = await getJson(edge, '/market/search?q=JUP')
    assert.equal(byName.status, 200)
    assert.ok(edge.calls.some((call) => call.path.endsWith('/search') && call.url.endsWith('query=jup')))
    assert.deepEqual(ids(byName.body.data.items), ['jupiter-exchange-solana'])
    assert.equal(byName.body.data.query, 'JUP')
    assert.deepEqual(attribution(byName.body), COINGECKO)

    const byTicker = await getJson(edge, '/market/search?q=aa')
    assert.deepEqual(ids(byTicker.body.data.items), [AAPL])
    assert.equal(byTicker.body.data.items[0].kind, 'stock')
    assert.deepEqual(attribution(byTicker.body), ONCHAIN)

    const byMint = await getJson(edge, `/market/search?q=${JUP}`)
    assert.deepEqual(byMint.body.data.items, [
      {
        kind: 'coin',
        id: 'jupiter-exchange-solana',
        symbol: 'JUP',
        name: 'Jupiter',
        image: 'https://img.example/jup.png',
        mint: JUP,
        price: 0.91,
        change24h: null,
        marketCap: 2.7e9,
        volume24h: 5e6,
        rank: null,
        stock: null,
      },
    ])

    const nothing = await getJson(edge, `/market/search?q=${UNKNOWN}`)
    assert.equal(nothing.status, 200)
    assert.deepEqual(nothing.body.data.items, [])

    for (const query of ['', '?q=', '?q=%20', `?q=${'x'.repeat(65)}`, '?q=a%0Ab']) {
      assert.equal((await getJson(edge, `/market/search${query}`)).status, 400, query)
    }
  })

  it('serves the asset page in dollars, euros and hryvnias, as plain text', async () => {
    const { status, body } = await getJson(edge, '/market/coin/jupiter-exchange-solana')
    assert.equal(status, 200)
    const page = body.data
    assert.deepEqual(
      [page.id, page.symbol, page.name, page.image, page.mint, page.rank],
      ['jupiter-exchange-solana', 'JUP', 'Jupiter', 'https://img.example/jup-large.png', JUP, 60],
    )
    assert.deepEqual(page.price, { usd: 0.9, eur: 0.9 * 0.9, uah: 0.9 * 41 })
    assert.equal(page.marketCap.usd, 2.7e9)
    assert.equal(page.fdv.usd, 6e9)
    assert.equal(page.volume24h.usd, 1.2e8)
    assert.deepEqual(page.change, { '1h': 0.4, '24h': -4.2, '7d': 3.3, '30d': null, '1y': 120.5 })
    assert.deepEqual(page.supply, { circulating: 3.2e9, total: 6.8e9, max: 1e10 })
    assert.deepEqual(page.ath, { usd: 2, date: '2024-01-31T15:05:04.000Z' })
    assert.equal(page.description, 'Jupiter is the swap aggregator & more.')
    assert.equal(page.homepage, 'https://jup.ag')
    assert.deepEqual(page.categories, ['Solana Ecosystem', 'Decentralized Exchange (DEX)'])
    assert.equal(page.price.btc, undefined)
    assert.deepEqual(attribution(body), COINGECKO)
  })

  it('answers 400 for a malformed coin id and 404 no_data for an unknown coin', async () => {
    for (const id of ['Bad_Id', 'a'.repeat(65), '%20']) {
      const { status, body } = await getJson(edge, `/market/coin/${id}`)
      assert.equal(status, 400, id)
      assert.equal(body.error, 'invalid_coin')
    }
    const missing = await getJson(edge, '/market/coin/missing-coin')
    assert.equal(missing.status, 404)
    assert.equal(missing.body.error, 'no_data')
  })

  it('serves the price chart of a coin and the candles of a Solana token', async () => {
    const chart = await getJson(edge, '/market/coin/jupiter-exchange-solana/chart')
    assert.equal(chart.status, 200)
    assert.ok(edge.calls.at(-1)?.url.endsWith('/coins/jupiter-exchange-solana/market_chart?days=7&vs_currency=usd'))
    assert.deepEqual(chart.body.data, {
      days: '7',
      prices: [
        [1765000000000, 0.9],
        [1765007200000, 0.91],
      ],
      volumes: [[1765000000000, 1.2e8]],
      marketCaps: [],
    })
    for (const days of ['14', 'MAX', '']) {
      assert.equal((await getJson(edge, `/market/coin/jupiter-exchange-solana/chart?days=${days}`)).status, 400, days)
    }

    const candles = await getJson(edge, `/market/token/solana/${NEW_TOKEN}/chart?range=1d`)
    assert.equal(candles.status, 200)
    assert.ok(
      edge.calls.at(-1)?.url.endsWith(`/tokens/${NEW_TOKEN}/ohlcv/minute?aggregate=15&currency=usd&limit=96`),
      edge.calls.at(-1)?.url,
    )
    assert.deepEqual(candles.body.data, {
      range: '1d',
      candles: [
        [1765006300, 1, 1, 1, 1, 10],
        [1765007200, 1, 2, 0.5, 1.5, 1000],
      ],
    })
    assert.deepEqual(attribution(candles.body), ONCHAIN)
    await getJson(edge, `/market/token/solana/${NEW_TOKEN}/chart`)
    assert.ok(edge.calls.at(-1)?.url.endsWith('/ohlcv/hour?aggregate=1&currency=usd&limit=168'))
    assert.equal((await getJson(edge, `/market/token/solana/${NEW_TOKEN}/chart?range=2y`)).status, 400)
    assert.equal((await getJson(edge, '/market/token/solana/BONK/chart?range=1d')).status, 400)
  })

  it('keeps provider keys out of answers, and coin ids, mints and search text out of the logs', async () => {
    const texts = await Promise.all(
      ['/market/list?section=stocks', '/market/trending', `/market/search?q=${JUP}`, '/market/coin/jupiter-exchange-solana'].map(
        async (path) => (await getJson(edge, path)).text,
      ),
    )
    for (const text of texts) {
      assert.ok(!text.includes(CG_KEY))
      assert.ok(!text.includes(DFLOW_KEY))
    }
    assert.ok(edge.logs.some((line) => line.startsWith('GET /market/coin/:id 200')))
    assert.ok(edge.logs.some((line) => line.startsWith('GET /market/search 200')))
    for (const secret of [JUP, AAPL, NEW_TOKEN, 'jupiter-exchange-solana', 'q=']) {
      assert.ok(edge.logs.every((line) => !line.includes(secret)), secret)
    }
  })
})
