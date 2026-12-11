import assert from 'node:assert/strict'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { after, before, describe, it } from 'node:test'

import { createEdgeApp } from '../src/app.ts'
import { loadConfig } from '../src/config.ts'

// Recent pool trades for "Lunko, check" (T-223, C-143): buy/sell pressure from
// `/onchain/networks/solana/pools/{pool}/trades`, shaped on Edge without trader wallet addresses.

const FAKE_KEY = 'CG-test-key-not-real-0000000000'
const SKR = 'SKRbvo6Gf7GondiT3BbTfuRDPqLWei4j2Qy2NPGZhW3'
const WSOL = 'So11111111111111111111111111111111111111112'
const POOL = 'Poo1AaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaA'
const TRADER_WALLET = 'Wa11etTraderSecretAddress1111111111111111111'
const TX_HASH = '5TxHashShouldStayOffThePhoneScreen111111111111111111111111111111111111111'

const TRADES_PAYLOAD = {
  data: [
    {
      id: 'solana_1',
      type: 'trade',
      attributes: {
        block_number: 310000001,
        tx_hash: TX_HASH,
        tx_from_address: TRADER_WALLET,
        from_token_amount: '10000',
        to_token_amount: '2.0',
        price_from_in_usd: '0.03',
        price_to_in_usd: '150.0',
        block_timestamp: '2026-12-11T09:10:00Z',
        // Even if `kind` were relative to the other side of a quote pool, `from_token_address === SKR`
        // proves the trader sold SKR.
        kind: 'buy',
        volume_in_usd: '300.00',
        from_token_address: SKR,
        to_token_address: WSOL,
        is_anomalous: false,
      },
    },
    {
      id: 'solana_2',
      type: 'trade',
      attributes: {
        block_number: 310000002,
        tx_hash: TX_HASH,
        tx_from_address: TRADER_WALLET,
        from_token_amount: '0.66',
        to_token_amount: '3333',
        price_from_in_usd: '150.0',
        price_to_in_usd: '0.03',
        block_timestamp: '2026-12-11T09:12:00Z',
        kind: 'buy',
        volume_in_usd: '100.00',
        from_token_address: WSOL,
        to_token_address: SKR,
        is_anomalous: false,
      },
    },
    {
      id: 'solana_3_anomalous',
      type: 'trade',
      attributes: {
        block_number: 310000003,
        tx_hash: TX_HASH,
        tx_from_address: TRADER_WALLET,
        block_timestamp: '2026-12-11T09:13:00Z',
        kind: 'sell',
        volume_in_usd: '999999.00',
        from_token_address: SKR,
        to_token_address: WSOL,
        is_anomalous: true,
      },
    },
  ],
  meta: { next_cursor: null },
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const json = async (response: Response): Promise<any> => response.json()

describe('Lunko Edge · recent pool trades (/market/pools/solana/:address/trades)', () => {
  const calls: Array<{ url: string; headers: Record<string, string> }> = []
  const logs: string[] = []
  let server: Server
  let base = ''

  before(async () => {
    const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input)
      calls.push({ url, headers: (init?.headers ?? {}) as Record<string, string> })
      if (url.includes(`/pools/${POOL}/trades`)) {
        return new Response(JSON.stringify(TRADES_PAYLOAD), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        })
      }
      return new Response(JSON.stringify({ error: 'not found' }), { status: 404 })
    }) as typeof fetch

    const config = loadConfig({ COINGECKO_API_KEY: FAKE_KEY, COINGECKO_PLAN: 'pro', RATE_LIMIT_PER_MINUTE: '1000' })
    const app = createEdgeApp(config, { fetchImpl, log: (line) => logs.push(line) })
    server = createServer((req, res) => void app.handle(req, res))
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  })

  after(() => server.close())

  it('computes buy/sell pressure for the target token, skips anomalous trades, caches, and attributes CoinGecko + GeckoTerminal', async () => {
    const before = calls.length
    const firstRes = await fetch(`${base}/market/pools/solana/${POOL}/trades?token=${SKR}`)
    assert.equal(firstRes.status, 200)
    const rawText = await firstRes.text()
    const first = JSON.parse(rawText)
    const second = await json(await fetch(`${base}/market/pools/solana/${POOL}/trades?token=${SKR}`))

    assert.equal(calls.length - before, 1, 'second call must come from cache')
    assert.equal(first.cache, 'miss')
    assert.equal(second.cache, 'hit')

    const call = calls.at(-1)
    assert.equal(
      call?.url,
      `https://pro-api.coingecko.com/api/v3/onchain/networks/solana/pools/${POOL}/trades?token=${SKR}`,
    )
    assert.equal(call?.headers['x-cg-pro-api-key'], FAKE_KEY)

    assert.deepEqual(
      first.attribution.map((line: { text: string }) => line.text),
      ['Data provided by CoinGecko', 'On-chain data provided by GeckoTerminal'],
    )
    assert.deepEqual(first.data, {
      pool: POOL,
      token: SKR,
      tradeCount: 2,
      buys: 1,
      sells: 1,
      buyVolumeUsd: 100,
      sellVolumeUsd: 300,
      buySharePercent: 25,
      sellSharePercent: 75,
      oldestAt: '2026-12-11T09:10:00Z',
      newestAt: '2026-12-11T09:12:00Z',
    })

    // Privacy & B-09: trader wallet addresses, tx hashes and API keys never leave Edge.
    assert.ok(!rawText.includes(TRADER_WALLET))
    assert.ok(!rawText.includes(TX_HASH))
    assert.ok(!rawText.includes(FAKE_KEY))
  })

  it('validates pool and token addresses and logs only the route pattern', async () => {
    assert.equal((await fetch(`${base}/market/pools/solana/not-a-pool/trades`)).status, 400)
    assert.equal((await fetch(`${base}/market/pools/solana/${POOL}/trades?token=SKR`)).status, 400)
    assert.ok(logs.some((line) => line.includes('/market/pools/solana/:address/trades ')))
    for (const secretOrAddress of [POOL, SKR, TRADER_WALLET, FAKE_KEY]) {
      assert.ok(logs.every((line) => !line.includes(secretOrAddress)))
    }
  })
})
