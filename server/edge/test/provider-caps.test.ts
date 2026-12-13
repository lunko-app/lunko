// Provider answers past their cap are never read to the end: a broken or hostile answer cannot fill
// Edge's memory. Past the cap an answer counts as the provider failing, so the last good one is served.

import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { CoinGeckoClient, MAX_MARKET_ANSWER_BYTES, TTL_MS } from '../src/coingecko.ts'
import { loadConfig } from '../src/config.ts'
import { DflowClient } from '../src/dflow.ts'
import { UpstreamError } from '../src/http.ts'
import { MarketScreen } from '../src/market.ts'
import { CG_KEY, DFLOW_KEY } from './fake-providers.ts'

const CHUNK = 64 * 1024
const MIB = 1024 * 1024

/** A provider that answers with a good JSON body, or with one that never ends; `pulled` counts what was read. */
function provider(good: unknown) {
  const state = { endless: false, pulled: 0 }
  const fetchImpl = (async () => {
    if (!state.endless) {
      return new Response(JSON.stringify(good), { status: 200, headers: { 'content-type': 'application/json' } })
    }
    const chunk = new Uint8Array(CHUNK).fill(0x20)
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        state.pulled += chunk.byteLength
        controller.enqueue(chunk)
      },
    })
    return new Response(body, { status: 200, headers: { 'content-type': 'application/json' } })
  }) as typeof fetch
  return { fetchImpl, state }
}

const failed = (error: unknown) => error instanceof UpstreamError && error.status === 502

describe('Lunko Edge · provider answers past their cap', () => {
  it('reads no market answer past its cap, and serves the last good one instead', async () => {
    let clock = Date.parse('2026-12-13T10:00:00Z')
    const market = provider({ data: { active_cryptocurrencies: 1 } })
    const config = loadConfig({ COINGECKO_API_KEY: CG_KEY, COINGECKO_PLAN: 'pro' })
    const client = new CoinGeckoClient(config.coingecko, market.fetchImpl, () => clock)
    market.state.endless = true
    await assert.rejects(client.global(), failed)
    assert.ok(market.state.pulled <= MAX_MARKET_ANSWER_BYTES + 2 * CHUNK, `read ${market.state.pulled} bytes`)
    market.state.endless = false
    assert.equal((await client.global()).cache, 'miss')
    clock += TTL_MS.global + 1
    market.state.endless = true
    const stale = await client.global()
    assert.equal(stale.stale, true, 'the last good answer, marked stale')
    assert.deepEqual(stale.data, { data: { active_cryptocurrencies: 1 } })
  })

  it('reads the coin list up to its own 16 MiB, and no other market answer past 4 MiB', async () => {
    // A coin list of 5 MiB: one coin on Solana and one with a very long name.
    const coins = [
      {
        id: 'jupiter-exchange-solana',
        name: 'Jupiter',
        platforms: { solana: 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN' },
      },
      { id: 'padding', name: 'x'.repeat(5 * MIB), platforms: {} },
    ]
    const big = { coins: [], data: {}, pad: 'x'.repeat(5 * MIB) }
    const state = { endlessList: false, pulled: 0, search: { coins: [] } as unknown }
    const json = (value: unknown) =>
      new Response(JSON.stringify(value), { status: 200, headers: { 'content-type': 'application/json' } })
    const fetchImpl = (async (input: string | URL | Request) => {
      const path = new URL(input instanceof Request ? input.url : input).pathname
      if (path.endsWith('/coins/list')) {
        if (!state.endlessList) return json(coins)
        const chunk = new Uint8Array(CHUNK).fill(0x20)
        const body = new ReadableStream<Uint8Array>({
          pull(controller) {
            state.pulled += chunk.byteLength
            controller.enqueue(chunk)
          },
        })
        return new Response(body, { status: 200, headers: { 'content-type': 'application/json' } })
      }
      if (path.endsWith('/search')) return json(state.search)
      if (path.endsWith('/global')) return json(big)
      // The stock list: a search goes on without it.
      return new Response('{}', { status: 500 })
    }) as typeof fetch
    const config = loadConfig({ COINGECKO_API_KEY: CG_KEY, COINGECKO_PLAN: 'pro' })
    const screenOf = () => {
      const market = new CoinGeckoClient(config.coingecko, fetchImpl)
      return { market, screen: new MarketScreen(market, new DflowClient(config.dflow, fetchImpl)) }
    }

    // A search needs the coin list: all 5 MiB of it are read.
    assert.ok(Buffer.byteLength(JSON.stringify(coins)) > 5 * MIB)
    const { market, screen } = screenOf()
    assert.deepEqual((await screen.search('zzz')).data, { query: 'zzz', items: [] })
    // Any other answer of 5 MiB is past the usual cap: the search's own, the global figures.
    assert.ok(Buffer.byteLength(JSON.stringify(big)) > 5 * MIB && 5 * MIB > MAX_MARKET_ANSWER_BYTES)
    state.search = big
    await assert.rejects(screen.search('yyy'), failed)
    await assert.rejects(market.global(), failed)

    // The coin list has a cap too: an endless one is not read past 16 MiB.
    state.endlessList = true
    state.search = { coins: [] }
    await assert.rejects(screenOf().screen.search('zzz'), failed)
    assert.ok(state.pulled > 5 * MIB && state.pulled <= 16 * MIB + 2 * CHUNK, `read ${state.pulled} bytes`)
  })

  it('reads no stock list past its cap', async () => {
    const stocks = provider([])
    const config = loadConfig({ DFLOW_API_KEY: DFLOW_KEY })
    const client = new DflowClient(config.dflow, stocks.fetchImpl)
    stocks.state.endless = true
    await assert.rejects(client.equities(), failed)
    assert.ok(stocks.state.pulled <= 2 * 1024 * 1024 + 2 * CHUNK, `read ${stocks.state.pulled} bytes`)
    assert.equal(client.failures, 1)
  })
})
