import assert from 'node:assert/strict'
import type { IncomingMessage } from 'node:http'
import { describe, it } from 'node:test'

import { loadConfig } from '../src/config.ts'
import { placeOf, stockTradingAt, STOCKS_UNAVAILABLE_HERE } from '../src/geo.ts'
import { WSOL_MINT } from '../src/market.ts'
import { getJson, JUP, SIGNATURE, SIGNED_TX, startEdge, TSLA, USDC, USER, type Edge } from './fake-providers.ts'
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
const submitCalls = (edge: Edge) => edge.calls.filter((call) => call.url.includes('submit-transaction')).length

function fakeRequest(headers: Record<string, string>): IncomingMessage {
  return { headers } as unknown as IncomingMessage
}

describe('Lunko Edge · where stocks are traded', () => {
  it('reads the country only from the network on Vercel, and counts an unknown place as no trading', () => {
    const trusted = { trustHeader: true, devCountry: null }
    assert.deepEqual(placeOf(fakeRequest(from('us')), trusted), { country: 'US', region: null })
    assert.deepEqual(placeOf(fakeRequest(from('UA', '43')), trusted), { country: 'UA', region: '43' })
    assert.deepEqual(placeOf(fakeRequest({ 'x-vercel-ip-country-region': '43' }), trusted), { country: null, region: null })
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
    assert.equal(stockTradingAt({ country: 'PL', region: '14' }), 'allowed', 'a region number means nothing in another country')
    assert.equal(stockTradingAt({ country: 'UA', region: null }), 'allowed', 'a known country without a region')
    for (const country of ['DE', 'PL', 'CA', 'MX', 'JP']) assert.equal(stockTradingAt({ country, region: null }), 'allowed')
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
})
