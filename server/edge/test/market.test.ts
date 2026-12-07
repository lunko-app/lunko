import assert from 'node:assert/strict'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { after, before, describe, it } from 'node:test'

import { createEdgeApp } from '../src/app.ts'
import { parseHoldersChartDays, parseSolanaAddresses } from '../src/coingecko.ts'
import { loadConfig } from '../src/config.ts'

// Living Card "Details" routes (P-17): top holders, the holder-count chart and pool lock data.

const FAKE_KEY = 'CG-test-key-not-real-0000000000'
const MINT = 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263'
// Made-up pool addresses: base58 is case-sensitive, so the mixed case must survive.
const POOL_A = 'Poo1AaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaA'
const POOL_B = 'Poo1BbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbB'

interface Call {
  url: string
  headers: Record<string, string>
}

async function startEdge() {
  const calls: Call[] = []
  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input)
    calls.push({ url, headers: (init?.headers ?? {}) as Record<string, string> })
    const body = url.includes('/top_holders')
      ? { data: { id: `solana_${MINT}`, type: 'top_holder', attributes: { holders: [] } } }
      : url.includes('/holders_chart')
        ? { data: { attributes: { token_holders_list: [['2026-12-06T00:00:00.000Z', 1015134]] } } }
        : { data: [] }
    return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } })
  }) as typeof fetch
  const logs: string[] = []
  const config = loadConfig({ COINGECKO_API_KEY: FAKE_KEY, COINGECKO_PLAN: 'pro', RATE_LIMIT_PER_MINUTE: '1000' })
  const app = createEdgeApp(config, { fetchImpl, log: (line) => logs.push(line) })
  const server: Server = createServer((req, res) => void app.handle(req, res))
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  return { base, calls, logs, server }
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const json = async (response: Response): Promise<any> => response.json()
const ATTRIBUTION = ['Data provided by CoinGecko', 'On-chain data provided by GeckoTerminal']

describe('Lunko Edge · Living Card details', () => {
  let edge: Awaited<ReturnType<typeof startEdge>>

  before(async () => {
    edge = await startEdge()
  })
  after(() => edge.server.close())

  it('serves the 40 largest holders by address, with both attributions, from cache the second time', async () => {
    assert.equal((await fetch(`${edge.base}/market/token/solana/BONK/holders`)).status, 400)
    const before = edge.calls.length
    const first = await json(await fetch(`${edge.base}/market/token/solana/${MINT}/holders`))
    const second = await json(await fetch(`${edge.base}/market/token/solana/${MINT}/holders`))
    assert.equal(edge.calls.length - before, 1)
    const call = edge.calls.at(-1)
    assert.equal(
      call?.url,
      `https://pro-api.coingecko.com/api/v3/onchain/networks/solana/tokens/${MINT}/top_holders?holders=40`,
    )
    assert.equal(call?.headers['x-cg-pro-api-key'], FAKE_KEY)
    assert.deepEqual(
      first.attribution.map((line: { text: string }) => line.text),
      ATTRIBUTION,
    )
    assert.equal(first.cache, 'miss')
    assert.equal(second.cache, 'hit')
    assert.match(first.asOf, /^\d{4}-\d{2}-\d{2}T/)
  })

  it('serves the holder-count chart for 7 days, 30 days or all time, and refuses other ranges', async () => {
    for (const days of ['7', '30', 'max']) {
      const response = await fetch(`${edge.base}/market/token/solana/${MINT}/holders-chart?days=${days}`)
      assert.equal(response.status, 200)
      assert.ok(edge.calls.at(-1)?.url.endsWith(`/tokens/${MINT}/holders_chart?days=${days}`))
      assert.deepEqual(
        (await json(response)).attribution.map((line: { text: string }) => line.text),
        ATTRIBUTION,
      )
    }
    // Without a range: 7 days, as at the provider (and from the cache filled above).
    const before = edge.calls.length
    assert.equal((await fetch(`${edge.base}/market/token/solana/${MINT}/holders-chart`)).status, 200)
    assert.equal(edge.calls.length, before)
    for (const days of ['14', '', 'MAX', '7,30']) {
      const response = await fetch(`${edge.base}/market/token/solana/${MINT}/holders-chart?days=${days}`)
      assert.equal(response.status, 400, `days=${days}`)
    }
    assert.equal((await fetch(`${edge.base}/market/token/solana/BONK/holders-chart?days=7`)).status, 400)
  })

  it('serves lock data for 1–30 pools, addresses kept exactly as written, with exchange names', async () => {
    const response = await fetch(`${edge.base}/market/pools/solana/multi?addresses=${POOL_B},${POOL_A},${POOL_B}`)
    assert.equal(response.status, 200)
    assert.equal(
      edge.calls.at(-1)?.url,
      `https://pro-api.coingecko.com/api/v3/onchain/networks/solana/pools/multi/${POOL_A},${POOL_B}?include=dex`,
    )
    assert.deepEqual(
      (await json(response)).attribution.map((line: { text: string }) => line.text),
      ATTRIBUTION,
    )
  })

  it('refuses a missing, malformed or too long pool list', async () => {
    // 31 distinct, well-formed addresses: refused for their number alone.
    const letters = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefg'
    const tooMany = Array.from(letters, (letter) => `Poo1${letter}${'z'.repeat(39)}`)
    assert.equal(parseSolanaAddresses(tooMany.slice(0, 30).join(','), 30)?.length, 30)
    for (const query of ['', '?addresses=', '?addresses=BONK', `?addresses=${POOL_A},0xabc`, `?addresses=${tooMany}`]) {
      const response = await fetch(`${edge.base}/market/pools/solana/multi${query}`)
      assert.equal(response.status, 400, query.slice(0, 40))
    }
  })

  it('never returns the provider key and keeps addresses out of the logs', async () => {
    const text = await (await fetch(`${edge.base}/market/token/solana/${MINT}/holders`)).text()
    assert.ok(!text.includes(FAKE_KEY))
    assert.ok(edge.logs.some((line) => line.includes('/market/token/solana/:address/holders ')))
    assert.ok(edge.logs.some((line) => line.includes('/market/token/solana/:address/holders-chart ')))
    assert.ok(edge.logs.some((line) => line.includes('/market/pools/solana/multi ')))
    for (const address of [MINT, POOL_A, POOL_B]) {
      assert.ok(edge.logs.every((line) => !line.includes(address)))
    }
  })
})

describe('Lunko Edge · details query parsing', () => {
  it('keeps the case of Solana addresses, drops repeats and sorts them', () => {
    assert.deepEqual(parseSolanaAddresses(` ${POOL_B} ,${POOL_A},${POOL_B}`, 30), [POOL_A, POOL_B])
    assert.equal(parseSolanaAddresses(null, 30), null)
    assert.equal(parseSolanaAddresses(`${POOL_A},${POOL_B}`, 1), null)
    assert.equal(parseSolanaAddresses(`${POOL_A},not-an-address`, 30), null)
  })

  it('accepts only the three chart ranges', () => {
    assert.equal(parseHoldersChartDays(null), '7')
    assert.equal(parseHoldersChartDays('30'), '30')
    assert.equal(parseHoldersChartDays('max'), 'max')
    assert.equal(parseHoldersChartDays('1'), null)
    assert.equal(parseHoldersChartDays(''), null)
  })
})

describe('Lunko Edge · market provider failures', () => {
  async function startFailing() {
    let clock = Date.parse('2026-12-07T10:00:00.000Z')
    const state = { status: 200, throws: false, calls: 0 }
    const fetchImpl = (async () => {
      state.calls += 1
      if (state.throws) throw new TypeError('fetch failed')
      const body =
        state.status === 200
          ? { data: { attributes: { holders: [{ address: 'x', percentage: '1.0' }] } } }
          : { error: 'upstream-detail', status: state.status }
      return new Response(JSON.stringify(body), { status: state.status, headers: { 'content-type': 'application/json' } })
    }) as typeof fetch
    const config = loadConfig({ COINGECKO_API_KEY: FAKE_KEY, COINGECKO_PLAN: 'pro', RATE_LIMIT_PER_MINUTE: '1000' })
    const app = createEdgeApp(config, { fetchImpl, log: () => {}, now: () => clock })
    const server: Server = createServer((req, res) => void app.handle(req, res))
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
    return { base, server, state, advance: (ms: number) => (clock += ms) }
  }

  it('answers a failing provider with a plain 502 or 503 that names nothing of the provider', async () => {
    const edge = await startFailing()
    try {
      for (const [status, expected] of [
        [500, 502],
        [403, 502],
        [429, 503],
      ] as const) {
        edge.state.status = status
        const response = await fetch(`${edge.base}/market/token/solana/${MINT}/info?status=${status}`)
        const text = await response.text()
        assert.equal(response.status, expected, `provider ${status}`)
        const body = JSON.parse(text)
        assert.equal(body.error, 'upstream_unavailable')
        assert.ok(!/coingecko|geckoterminal|market data provider|upstream-detail/i.test(text), text)
        assert.ok(!text.includes(String(status)), `the provider status ${status} stays out of the answer`)
        edge.advance(15 * 60_000)
      }
      edge.state.throws = true
      const unreachable = await fetch(`${edge.base}/market/global`)
      assert.equal(unreachable.status, 502)
      assert.equal((await json(unreachable)).error, 'upstream_unavailable')
    } finally {
      edge.server.close()
    }
  })

  it('turns a provider 404 into no_data and remembers it for five minutes', async () => {
    const edge = await startFailing()
    try {
      edge.state.status = 404
      const first = await fetch(`${edge.base}/market/token/solana/${MINT}/holders`)
      assert.equal(first.status, 404)
      assert.equal((await json(first)).error, 'no_data')
      const calls = edge.state.calls
      assert.equal((await fetch(`${edge.base}/market/token/solana/${MINT}/holders`)).status, 404)
      assert.equal(edge.state.calls, calls, 'the second ask is answered from memory')
      edge.advance(5 * 60_000 + 1)
      edge.state.status = 200
      const later = await fetch(`${edge.base}/market/token/solana/${MINT}/holders`)
      assert.equal(later.status, 200)
      assert.equal(edge.state.calls, calls + 1)
    } finally {
      edge.server.close()
    }
  })

  it('serves the last good answer, marked stale with its own time, for less than 24 hours', async () => {
    const edge = await startFailing()
    try {
      const good = await json(await fetch(`${edge.base}/market/token/solana/${MINT}/holders`))
      assert.equal(good.stale, undefined)
      edge.advance(2 * 60 * 60_000)
      edge.state.status = 500
      const stale = await fetch(`${edge.base}/market/token/solana/${MINT}/holders`)
      assert.equal(stale.status, 200)
      const body = await json(stale)
      assert.equal(body.stale, true)
      assert.equal(body.asOf, good.asOf)
      assert.deepEqual(body.data, good.data)
      edge.advance(22 * 60 * 60_000)
      const expired = await fetch(`${edge.base}/market/token/solana/${MINT}/holders`)
      assert.equal(expired.status, 502, 'nothing older than the provider allows is served')
    } finally {
      edge.server.close()
    }
  })
})
