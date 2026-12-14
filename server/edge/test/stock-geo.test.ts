import assert from 'node:assert/strict'
import type { IncomingMessage } from 'node:http'
import { describe, it } from 'node:test'

import { loadConfig } from '../src/config.ts'
import { EQUITIES_RETRY_MS, EQUITY_MINT_KEEP_MS } from '../src/dflow.ts'
import { placeOf, stockTradingAt, STOCKS_UNAVAILABLE_HERE } from '../src/geo.ts'
import { WSOL_MINT } from '../src/market.ts'
import {
  EQUITIES,
  getJson,
  HIDDEN_STOCK,
  JUP,
  SIGNATURE,
  SIGNED_TX,
  startEdge,
  TSLA,
  USDC,
  USER,
  type Edge,
} from './fake-providers.ts'
import { REPORT_HEADERS } from './health-report.ts'

// Tokenized stocks are neither bought nor sold from the places src/geo.ts lists. Everything else stays open.

const ON_VERCEL = { VERCEL: '1', DEV_COUNTRY: '' }

const post = (edge: Edge, path: string, body: unknown, headers: Record<string, string> = {}) =>
  getJson(edge, path, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body),
  })

const from = (country: string, region?: string): Record<string, string> => ({
  'x-vercel-ip-country': country,
  ...(region ? { 'x-vercel-ip-country-region': region } : {}),
})

const BUY_TSLA = { inputMint: USDC, outputMint: TSLA, amount: '1000000', userPublicKey: USER }
const SELL_TSLA = { inputMint: TSLA, outputMint: USDC, amount: '1000', userPublicKey: USER }
const SWAP_SOL = { inputMint: WSOL_MINT, outputMint: JUP, amount: '1000', userPublicKey: USER }

const orderCalls = (edge: Edge) => edge.calls.filter((call) => call.path === '/order').length
/** The query of the last order Edge asked DFlow for. */
const lastOrder = (edge: Edge) =>
  new URL(edge.calls.findLast((call) => call.path === '/order')?.url ?? 'http://none/').searchParams
const listCalls = (edge: Edge) => edge.calls.filter((call) => call.path === '/equities').length
const submitCalls = (edge: Edge) => edge.calls.filter((call) => call.url.includes('submit-transaction')).length

function fakeRequest(headers: Record<string, string>): IncomingMessage {
  return { headers } as unknown as IncomingMessage
}

describe('Lunko Edge · where stocks are traded', () => {
  it('reads the country only from the network on Vercel, and counts an unknown place as no trading', () => {
    const trusted = { trustHeader: true, devCountry: null }
    assert.deepEqual(placeOf(fakeRequest(from('us')), trusted), { country: 'US', region: null })
    assert.deepEqual(placeOf(fakeRequest(from('UA', '43')), trusted), { country: 'UA', region: '43' })
    assert.deepEqual(placeOf(fakeRequest({ 'x-vercel-ip-country-region': '43' }), trusted), {
      country: null,
      region: null,
    })
    assert.deepEqual(placeOf(fakeRequest({}), trusted), { country: null, region: null })
    for (const odd of ['XX', 'ZZ', 'USA', '1', '']) {
      assert.equal(placeOf(fakeRequest(from(odd)), trusted).country, null, odd)
    }
    // Off Vercel a client could write the header itself: it is not read.
    assert.deepEqual(placeOf(fakeRequest(from('DE')), { trustHeader: false, devCountry: null }), {
      country: null,
      region: null,
    })
    assert.deepEqual(placeOf(fakeRequest(from('US')), { trustHeader: false, devCountry: 'DE' }), {
      country: 'DE',
      region: null,
    })

    for (const country of ['US', 'PR', 'GU', 'VI', 'AS', 'MP', 'UM', 'GB', 'CU', 'IR', 'KP', 'SY', 'RU', 'BY']) {
      assert.equal(stockTradingAt({ country, region: null }), 'off', country)
    }
    for (const region of ['09', '14', '40', '43']) {
      assert.equal(stockTradingAt({ country: 'UA', region }), 'off', region)
    }
    assert.equal(stockTradingAt({ country: 'UA', region: '30' }), 'allowed', 'Kyiv')
    assert.equal(
      stockTradingAt({ country: 'PL', region: '14' }),
      'allowed',
      'a region number means nothing in another country',
    )
    assert.equal(stockTradingAt({ country: 'UA', region: null }), 'allowed', 'a known country without a region')
    for (const country of ['DE', 'PL', 'CA', 'MX', 'JP'])
      assert.equal(stockTradingAt({ country, region: null }), 'allowed')
    assert.equal(stockTradingAt({ country: null, region: null }), 'unknown')
  })

  it('counts a region it cannot read as an unknown place where the country has closed regions', () => {
    const trusted = { trustHeader: true, devCountry: null }
    // Two values joined by the network: a client's own copy appended to the real one, in either order.
    for (const joined of ['43, 30', '30, 43', '43,30', '4300']) {
      const place = placeOf(fakeRequest(from('UA', joined)), trusted)
      assert.deepEqual(place, { country: 'UA', region: null, regionUnreadable: true }, joined)
      assert.equal(stockTradingAt(place), 'unknown', joined)
    }
    // A country without closed regions counts by the country alone.
    assert.equal(stockTradingAt(placeOf(fakeRequest(from('PL', '14, 02')), trusted)), 'allowed')
    assert.equal(stockTradingAt(placeOf(fakeRequest(from('US', '?')), trusted)), 'off')
    // No region header at all is still read by the country.
    assert.equal(stockTradingAt(placeOf(fakeRequest(from('UA')), trusted)), 'allowed')
  })

  it('takes DEV_COUNTRY only outside production, and only as two capital letters', () => {
    assert.equal(loadConfig({ DEV_COUNTRY: 'PL' }).geo.devCountry, 'PL')
    assert.equal(loadConfig({ DEV_COUNTRY: ' ' }).geo.devCountry, null)
    assert.equal(loadConfig({}).geo.trustHeader, false)
    assert.equal(loadConfig({ VERCEL: '1' }).geo.trustHeader, true)
    assert.throws(() => loadConfig({ DEV_COUNTRY: 'pl' }), /DEV_COUNTRY must be a two-letter country code/)
    assert.throws(
      () =>
        loadConfig({
          AUTH_CHALLENGE_SECRET: Buffer.alloc(32).toString('base64url'),
          DEV_COUNTRY: 'DE',
          EDGE_JWT_PRIVATE_KEY: 'x',
          NAMES_DATABASE_URL: 'postgres://h/db',
          NODE_ENV: 'production',
          RPC_MAINNET_URL: 'https://rpc.example/',
        }),
      /DEV_COUNTRY must not be set in production/,
    )
  })

  it('refuses a stock buy or sell from the United States with a stable code, before asking the provider', async () => {
    const edge = await startEdge(ON_VERCEL)
    try {
      for (const body of [BUY_TSLA, SELL_TSLA]) {
        const before = orderCalls(edge)
        const refused = await post(edge, '/swap/order', body, from('US'))
        assert.equal(refused.status, 422)
        assert.equal(refused.body.error, STOCKS_UNAVAILABLE_HERE)
        assert.equal(refused.body.error, 'stocks_unavailable_here')
        // Apps that do not know the code yet show their sentence for a pair without a route.
        assert.equal(refused.body.reason, 'no_route')
        assert.equal(refused.body.place, 'listed')
        assert.equal(orderCalls(edge), before, 'no order was asked for')
        assert.ok(!/law|legal|sanction|regulat/i.test(refused.text), refused.text)
      }
      for (const [country, region] of [['PR'], ['GB'], ['UA', '43'], ['UA', '14']] as const) {
        const refused = await post(edge, '/swap/order', BUY_TSLA, from(country, region))
        assert.equal(refused.status, 422, `${country}-${region}`)
        assert.equal(refused.body.error, STOCKS_UNAVAILABLE_HERE)
      }
      const joined = await post(edge, '/swap/order', BUY_TSLA, from('UA', '43, 30'))
      assert.deepEqual([joined.status, joined.body.error, joined.body.place], [422, STOCKS_UNAVAILABLE_HERE, 'unknown'])
    } finally {
      edge.server.close()
    }
  })

  it('makes a stock order from anywhere else', async () => {
    const edge = await startEdge(ON_VERCEL)
    try {
      for (const [country, region] of [['DE'], ['UA', '30'], ['UA'], ['CA']] as const) {
        const made = await post(edge, '/swap/order', BUY_TSLA, from(country, region))
        assert.equal(made.status, 200, `${country}-${region}`)
        assert.equal(made.body.execution, 'async')
        assert.deepEqual(made.body.stock, { ticker: 'TSLA', provider: 'xstocks' })
      }
      const sent = await post(edge, '/swap/submit', { transaction: SIGNED_TX }, from('DE'))
      assert.equal(sent.status, 200)
      assert.deepEqual(sent.body, { signature: SIGNATURE })
    } finally {
      edge.server.close()
    }
  })

  it('refuses a stock order when the network names no country, and reads no header off Vercel', async () => {
    const vercel = await startEdge(ON_VERCEL)
    try {
      for (const headers of [{}, from('XX'), from('')]) {
        const refused = await post(vercel, '/swap/order', BUY_TSLA, headers)
        assert.equal(refused.status, 422)
        assert.equal(refused.body.error, STOCKS_UNAVAILABLE_HERE)
        assert.equal(refused.body.place, 'unknown')
      }
      const health = await getJson(vercel, '/health', { headers: { ...REPORT_HEADERS, ...from('PL', '14') } })
      assert.deepEqual(health.body.geo, { header: 'trusted', country: 'PL', region: '14' })
    } finally {
      vercel.server.close()
    }
    const local = await startEdge({ DEV_COUNTRY: '' })
    try {
      const refused = await post(local, '/swap/order', BUY_TSLA, from('DE'))
      assert.equal(refused.status, 422, 'a header written by the client counts for nothing')
      assert.equal(refused.body.place, 'unknown')
      const health = await getJson(local, '/health', { headers: { ...REPORT_HEADERS, ...from('DE') } })
      assert.deepEqual(health.body.geo, { header: 'not_trusted', country: null, region: null })
    } finally {
      local.server.close()
    }
    const listed = await startEdge({ DEV_COUNTRY: 'US' })
    try {
      assert.equal((await post(listed, '/swap/order', BUY_TSLA)).status, 422)
    } finally {
      listed.server.close()
    }
  })

  it('refuses sending a signed stock transaction from a listed or unknown place', async () => {
    const edge = await startEdge(ON_VERCEL)
    try {
      for (const headers of [from('US'), {}]) {
        const before = submitCalls(edge)
        const refused = await post(edge, '/swap/submit', { transaction: SIGNED_TX }, headers)
        assert.equal(refused.status, 422)
        assert.equal(refused.body.error, STOCKS_UNAVAILABLE_HERE)
        assert.equal(submitCalls(edge), before, 'nothing was sent')
      }
    } finally {
      edge.server.close()
    }
  })

  it('keeps swaps of ordinary tokens, stock quotes, prices, the stock list and order status open from the United States', async () => {
    const edge = await startEdge(ON_VERCEL)
    try {
      const swap = await post(edge, '/swap/order', SWAP_SOL, from('US'))
      assert.equal(swap.status, 200, 'an ordinary swap with a wallet')
      assert.equal(swap.body.stock, null)
      const noCountry = await post(edge, '/swap/order', SWAP_SOL)
      assert.equal(noCountry.status, 200, 'an ordinary swap where the country is not known')
      const quote = await post(edge, '/swap/order', { ...BUY_TSLA, userPublicKey: undefined }, from('US'))
      assert.equal(quote.status, 200, 'a stock price without a wallet')
      assert.deepEqual(quote.body.stock, { ticker: 'TSLA', provider: 'xstocks' })
      const list = await getJson(edge, '/swap/equities', { headers: from('US') })
      assert.equal(list.status, 200)
      assert.ok(list.body.data.some((equity: { ticker: string }) => equity.ticker === 'TSLA'))
      const markets = await getJson(edge, '/market/list?section=crypto', { headers: from('US') })
      assert.equal(markets.status, 200, 'market prices')
      const status = await post(
        edge,
        '/swap/order-status',
        { signature: SIGNATURE, inputMint: USDC, outputMint: TSLA, inAmount: '1000000' },
        from('US'),
      )
      assert.equal(status.status, 200, 'an order already made')
    } finally {
      edge.server.close()
    }
  })

  it('waits for the stock list before a wallet order from a listed place, and never blocks an allowed one', async () => {
    const edge = await startEdge(ON_VERCEL)
    try {
      edge.state.equitiesStatus = 503
      const waiting = await post(edge, '/swap/order', BUY_TSLA, from('US'))
      assert.equal(waiting.status, 503)
      assert.equal(waiting.body.error, 'upstream_unavailable')
      const allowed = await post(edge, '/swap/order', SWAP_SOL, from('DE'))
      assert.equal(allowed.status, 200)
    } finally {
      edge.server.close()
    }
  })

  it('knows a stock by every mint DFlow lists, also one whose entry is not shown', async () => {
    const edge = await startEdge(ON_VERCEL)
    try {
      const list = await getJson(edge, '/swap/equities', { headers: from('DE') })
      assert.ok(!list.body.data.some((equity: { mint: string }) => equity.mint === HIDDEN_STOCK), 'not shown')
      const buy = { ...BUY_TSLA, outputMint: HIDDEN_STOCK }
      const sell = { ...SELL_TSLA, inputMint: HIDDEN_STOCK }
      const before = orderCalls(edge)
      for (const [body, headers] of [
        [buy, from('US')],
        [sell, from('US')],
        [sell, from('UA', '43')],
        [buy, {}],
      ] as const) {
        const refused = await post(edge, '/swap/order', body, headers)
        assert.deepEqual([refused.status, refused.body.error], [422, STOCKS_UNAVAILABLE_HERE], JSON.stringify(headers))
      }
      assert.equal(orderCalls(edge), before, 'no order was asked for')
      const made = await post(edge, '/swap/order', buy, from('UA', '30'))
      assert.equal(made.status, 200)
      assert.equal(made.body.stock, null, 'the answer names no stock it does not show')
      assert.equal(lastOrder(edge).get('enableRfq'), 'true', 'it is traded as a stock')
    } finally {
      edge.server.close()
    }
  })

  it('asks market makers for a stock: a wallet order only from an allowed place, a price without a wallet from anywhere', async () => {
    const edge = await startEdge(ON_VERCEL)
    try {
      assert.equal((await post(edge, '/swap/order', BUY_TSLA, from('DE'))).status, 200)
      assert.equal(lastOrder(edge).get('enableRfq'), 'true')
      for (const headers of [from('US'), {}]) {
        const price = await post(edge, '/swap/order', { ...BUY_TSLA, userPublicKey: undefined }, headers)
        assert.equal(price.status, 200, 'a price without a wallet builds no transaction')
        assert.equal(lastOrder(edge).get('userPublicKey'), null)
        assert.equal(lastOrder(edge).get('enableRfq'), 'true', 'a stock price is asked as a stock')
      }
      assert.equal((await post(edge, '/swap/order', SWAP_SOL, from('US'))).status, 200)
      assert.equal(lastOrder(edge).get('enableRfq'), null, 'an ordinary swap from a listed place')
      const before = orderCalls(edge)
      for (const headers of [from('US'), from('UA', '14'), {}]) {
        assert.equal((await post(edge, '/swap/order', SELL_TSLA, headers)).status, 422)
      }
      assert.equal(orderCalls(edge), before, 'a stock order from a listed or unknown place never reaches DFlow')
    } finally {
      edge.server.close()
    }
  })

  it('answers 503 to every wallet order from a listed or unknown place while no stock list was ever read', async () => {
    const edge = await startEdge(ON_VERCEL)
    try {
      edge.state.equitiesStatus = 503
      for (const headers of [from('US'), {}, from('UA', '43, 30')]) {
        for (const body of [SWAP_SOL, BUY_TSLA]) {
          const waiting = await post(edge, '/swap/order', body, headers)
          assert.deepEqual(
            [waiting.status, waiting.body.error],
            [503, 'upstream_unavailable'],
            JSON.stringify([body, headers]),
          )
        }
      }
      assert.equal(
        (await post(edge, '/swap/order', SWAP_SOL, from('DE'))).status,
        200,
        'an allowed place is never blocked',
      )
      const quote = await post(edge, '/swap/order', { ...SWAP_SOL, userPublicKey: undefined }, from('US'))
      assert.equal(quote.status, 200, 'a price without a wallet stays open')
      edge.state.equitiesStatus = 200
      edge.advance(EQUITIES_RETRY_MS)
      assert.equal((await post(edge, '/swap/order', SWAP_SOL, from('US'))).status, 200, 'once the list is read')
    } finally {
      edge.server.close()
    }
  })

  it('goes by the last good list for a day while DFlow does not give a new one', async () => {
    const edge = await startEdge(ON_VERCEL)
    try {
      assert.equal((await getJson(edge, '/swap/equities')).status, 200)
      edge.state.equitiesStatus = 503
      edge.advance(2 * 60 * 60_000)
      for (const body of [BUY_TSLA, { ...BUY_TSLA, outputMint: HIDDEN_STOCK }]) {
        assert.equal((await post(edge, '/swap/order', body, from('US'))).status, 422, 'refused by the copy')
      }
      assert.equal((await post(edge, '/swap/order', SWAP_SOL, from('US'))).status, 200, 'an ordinary swap by the copy')
      assert.equal((await post(edge, '/swap/order', BUY_TSLA, from('DE'))).status, 200)
      edge.advance(23 * 60 * 60_000)
      const old = await post(edge, '/swap/order', SWAP_SOL, from('US'))
      assert.deepEqual([old.status, old.body.error], [503, 'upstream_unavailable'], 'past a day the copy is gone')
    } finally {
      edge.server.close()
    }
  })

  it('keeps a stock that drops out of a new list a stock for a day', async () => {
    const edge = await startEdge(ON_VERCEL)
    try {
      assert.equal((await getJson(edge, '/swap/equities')).status, 200)
      edge.state.equitiesBody = EQUITIES.filter((equity) => equity.ticker === 'NVDA')
      edge.advance(61 * 60_000)
      const shown = await getJson(edge, '/swap/equities', { headers: from('DE') })
      assert.deepEqual(
        shown.body.data.map((equity: { ticker: string }) => equity.ticker),
        ['NVDA'],
        'the app is shown the new list',
      )
      const before = orderCalls(edge)
      for (const body of [BUY_TSLA, SELL_TSLA, { ...BUY_TSLA, outputMint: HIDDEN_STOCK }]) {
        const refused = await post(edge, '/swap/order', body, from('US'))
        assert.deepEqual([refused.status, refused.body.error], [422, STOCKS_UNAVAILABLE_HERE], 'still a stock')
      }
      assert.equal(orderCalls(edge), before)
      assert.equal((await post(edge, '/swap/order', BUY_TSLA, from('DE'))).status, 200)
      assert.equal(lastOrder(edge).get('enableRfq'), 'true', 'traded as a stock')
      edge.advance(EQUITY_MINT_KEEP_MS)
      assert.equal((await post(edge, '/swap/order', BUY_TSLA, from('US'))).status, 200, 'a day later an ordinary token')
      assert.equal(lastOrder(edge).get('enableRfq'), null)
    } finally {
      edge.server.close()
    }
  })

  it('asks DFlow for the list at most once a minute while it fails, and counts each failure', async () => {
    const edge = await startEdge(ON_VERCEL)
    try {
      edge.state.equitiesStatus = 503
      for (let i = 0; i < 3; i += 1) {
        assert.equal((await post(edge, '/swap/order', BUY_TSLA, from('US'))).status, 503)
      }
      const reads = listCalls(edge)
      assert.ok(reads >= 1)
      edge.advance(EQUITIES_RETRY_MS - 1_000)
      assert.equal((await post(edge, '/swap/order', SWAP_SOL, from('US'))).status, 503)
      assert.equal(listCalls(edge), reads, 'within the minute DFlow is not asked again')
      const failed = await getJson(edge, '/health', { headers: REPORT_HEADERS })
      assert.deepEqual(failed.body.swap.stockList, { failures: 1, lastGoodAt: null })
      assert.ok(failed.body.swap.failures >= 1)

      edge.state.equitiesStatus = 200
      edge.state.equitiesBody = []
      edge.advance(1_000)
      assert.equal((await post(edge, '/swap/order', SWAP_SOL, from('US'))).status, 503, 'an empty list is no list')
      const empty = await getJson(edge, '/health', { headers: REPORT_HEADERS })
      assert.equal(empty.body.swap.stockList.failures, 2)
      assert.equal(empty.body.swap.failures, failed.body.swap.failures + 1, 'counted with the provider failures')

      edge.state.equitiesBody = undefined
      edge.advance(EQUITIES_RETRY_MS)
      assert.equal((await post(edge, '/swap/order', BUY_TSLA, from('US'))).status, 422)
      const good = await getJson(edge, '/health', { headers: REPORT_HEADERS })
      assert.equal(good.body.swap.stockList.failures, 2)
      assert.equal(typeof good.body.swap.stockList.lastGoodAt, 'string')
    } finally {
      edge.server.close()
    }
  })

  it('takes a list without a single mint for no list: neither a cold nor a warm instance trades stocks by it', async () => {
    for (const empty of [[], [{ ticker: 'TSLA', provider: 'xstocks' }], [{ ticker: 'TSLA', mint: 'not-a-mint' }]]) {
      const cold = await startEdge(ON_VERCEL)
      try {
        cold.state.equitiesBody = empty
        for (const body of [BUY_TSLA, SELL_TSLA, SWAP_SOL]) {
          const waiting = await post(cold, '/swap/order', body, from('US'))
          assert.deepEqual([waiting.status, waiting.body.error], [503, 'upstream_unavailable'], JSON.stringify(empty))
        }
        assert.equal(orderCalls(cold), 0, 'nothing reached the provider')
      } finally {
        cold.server.close()
      }
    }
    const warm = await startEdge(ON_VERCEL)
    try {
      assert.equal((await getJson(warm, '/swap/equities')).status, 200)
      warm.state.equitiesBody = []
      warm.advance(2 * 60 * 60_000)
      for (const body of [BUY_TSLA, SELL_TSLA]) {
        const refused = await post(warm, '/swap/order', body, from('US'))
        assert.deepEqual(
          [refused.status, refused.body.error],
          [422, STOCKS_UNAVAILABLE_HERE],
          'the good copy still decides',
        )
      }
      assert.equal((await post(warm, '/swap/order', BUY_TSLA, from('DE'))).status, 200)
      assert.equal(lastOrder(warm).get('enableRfq'), 'true', 'a stock stays a stock')
    } finally {
      warm.server.close()
    }
  })

  it('refuses sending a signed stock transaction from a closed region, and sends it from an open one', async () => {
    const edge = await startEdge(ON_VERCEL)
    try {
      for (const region of ['09', '43']) {
        const refused = await post(edge, '/swap/submit', { transaction: SIGNED_TX }, from('UA', region))
        assert.deepEqual([refused.status, refused.body.error], [422, STOCKS_UNAVAILABLE_HERE], region)
      }
      assert.equal(submitCalls(edge), 0)
      assert.equal((await post(edge, '/swap/submit', { transaction: SIGNED_TX }, from('UA', '30'))).status, 200)
    } finally {
      edge.server.close()
    }
  })
})
