import assert from 'node:assert/strict'
import { createServer, request as httpRequest, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { after, before, describe, it } from 'node:test'

import { createLocalJWKSet, jwtVerify } from 'jose'

import { createEdgeApp } from '../src/app.ts'
import { loadConfig, type EdgeConfig } from '../src/config.ts'

const FAKE_KEY = 'CG-test-key-not-real-0000000000'
const MINT = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v'

interface Upstream {
  calls: Array<{ url: string; headers: Record<string, string>; body?: string }>
  respond: (url: string) => { status: number; body: unknown }
}

function fakeFetch(upstream: Upstream): typeof fetch {
  return (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input)
    upstream.calls.push({ url, headers: (init?.headers ?? {}) as Record<string, string>, body: init?.body as string })
    const { status, body } = upstream.respond(url)
    return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
  }) as typeof fetch
}

async function startEdge(overrides: Partial<EdgeConfig> = {}, env: NodeJS.ProcessEnv = {}) {
  const upstream: Upstream = {
    calls: [],
    respond: (url) => {
      if (url.includes('/global'))
        return { status: 200, body: { data: { market_cap_change_percentage_24h_usd: -6.2 } } }
      if (url.includes('/simple/price')) return { status: 200, body: { solana: { usd: 150, uah: 6200 } } }
      if (url.includes('/onchain/')) return { status: 200, body: { data: { id: `solana_${MINT}` } } }
      return { status: 200, body: { jsonrpc: '2.0', id: 1, result: { value: { blockhash: 'abc' } } } }
    },
  }
  const logs: string[] = []
  const config = { ...loadConfig({ RATE_LIMIT_PER_MINUTE: '1000', ...env }), ...overrides }
  const app = createEdgeApp(config, { fetchImpl: fakeFetch(upstream), log: (line) => logs.push(line) })
  const server: Server = createServer((req, res) => void app.handle(req, res))
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  return { app, base, logs, server, upstream }
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const json = async (response: Response): Promise<any> => response.json()

const rpcBody = (method: string) => JSON.stringify({ jsonrpc: '2.0', id: 1, method, params: [] })
const post = (url: string, body: string) =>
  fetch(url, { body, headers: { 'content-type': 'application/json' }, method: 'POST' })

describe('Lunko Edge', () => {
  let edge: Awaited<ReturnType<typeof startEdge>>

  before(async () => {
    edge = await startEdge({}, { COINGECKO_API_KEY: FAKE_KEY, COINGECKO_PLAN: 'pro' })
  })
  after(() => edge.server.close())

  it('reports health without exposing secrets', async () => {
    const response = await fetch(`${edge.base}/health`)
    const text = await response.text()
    assert.equal(response.status, 200)
    assert.equal(JSON.parse(text).status, 'ok')
    assert.ok(!text.includes(FAKE_KEY))
  })

  it('serves market data from cache on the second call, with attribution and as-of time', async () => {
    const before = edge.upstream.calls.length
    const first = await json(await fetch(`${edge.base}/market/global`))
    const second = await json(await fetch(`${edge.base}/market/global`))
    assert.equal(edge.upstream.calls.length - before, 1)
    assert.equal(first.cache, 'miss')
    assert.equal(second.cache, 'hit')
    assert.equal(second.asOf, first.asOf)
    assert.match(first.asOf, /^\d{4}-\d{2}-\d{2}T/)
    assert.deepEqual(
      first.attribution.map((line: { text: string }) => line.text),
      ['Data provided by CoinGecko'],
    )
  })

  it('adds the provider key on the way out and never returns it', async () => {
    const response = await fetch(`${edge.base}/market/price?ids=solana&vs=usd,uah`)
    const text = await response.text()
    const call = edge.upstream.calls.at(-1)
    assert.equal(response.status, 200)
    assert.equal(call?.headers['x-cg-pro-api-key'], FAKE_KEY)
    assert.ok(call?.url.startsWith('https://pro-api.coingecko.com/api/v3/simple/price'))
    assert.ok(!text.includes(FAKE_KEY))
  })

  it('identifies tokens by address, never by ticker, and attributes on-chain data', async () => {
    const byTicker = await fetch(`${edge.base}/market/token/solana/BONK`)
    assert.equal(byTicker.status, 400)
    const byAddress = await json(await fetch(`${edge.base}/market/token/solana/${MINT}`))
    assert.deepEqual(
      byAddress.attribution.map((line: { text: string }) => line.text),
      ['Data provided by CoinGecko', 'On-chain data provided by GeckoTerminal'],
    )
    const tokenCall = edge.upstream.calls.find((call) => call.url.includes(`/onchain/networks/solana/tokens/${MINT}?`))
    // The largest pools, each with the balance and dollar liquidity of both sides: the app counts money
    // by the side of SOL, USDC or USDT, as a look-alike pool inflates the token's own side.
    assert.ok(
      tokenCall?.url.endsWith(`/tokens/${MINT}?include=top_pools&include_composition=true`),
      'the token comes with its largest pools and their composition',
    )
  })

  it('serves holders and issuer rights by address, with both attributions', async () => {
    assert.equal((await fetch(`${edge.base}/market/token/solana/BONK/info`)).status, 400)
    const info = await json(await fetch(`${edge.base}/market/token/solana/${MINT}/info`))
    assert.ok(edge.upstream.calls.some((call) => call.url.endsWith(`/onchain/networks/solana/tokens/${MINT}/info`)))
    assert.equal(info.attribution.length, 2)
    assert.ok(typeof info.asOf === 'string')
  })

  it('keeps wallet addresses out of the logs', () => {
    assert.ok(edge.logs.some((line) => line.includes('/market/token/solana/:address')))
    assert.ok(edge.logs.every((line) => !line.includes(MINT)))
  })

  it('forwards allowed RPC methods and refuses the rest', async () => {
    assert.equal((await post(`${edge.base}/rpc/devnet`, rpcBody('getLatestBlockhash'))).status, 200)
    assert.equal((await post(`${edge.base}/rpc/devnet`, rpcBody('getProgramAccounts'))).status, 403)
    assert.equal((await post(`${edge.base}/rpc/mainnet`, rpcBody('requestAirdrop'))).status, 403)
    assert.equal((await post(`${edge.base}/rpc/testnet`, rpcBody('getSlot'))).status, 404)
  })

  it('refuses a batch containing one forbidden method', async () => {
    const batch = JSON.stringify([
      { jsonrpc: '2.0', id: 1, method: 'getSlot' },
      { jsonrpc: '2.0', id: 2, method: 'getProgramAccounts' },
    ])
    assert.equal((await post(`${edge.base}/rpc/mainnet`, batch)).status, 403)
  })

  it('hides the development token route unless it is enabled', async () => {
    const response = await post(`${edge.base}/dev/xmtp-token`, JSON.stringify({ subject: 'device-1' }))
    assert.equal(response.status, 404)
  })

  it('answers 400 to a path no URL parser can read, and keeps serving', async () => {
    for (const path of ['//', '//:', '//[']) {
      const answer = await new Promise<{ status: number; body: string }>((resolve, reject) => {
        const request = httpRequest(
          { host: '127.0.0.1', port: new URL(edge.base).port, path, method: 'GET' },
          (response) => {
            let body = ''
            response.setEncoding('utf8')
            response.on('data', (chunk: string) => (body += chunk))
            response.on('end', () => resolve({ status: response.statusCode ?? 0, body }))
          },
        )
        request.on('error', reject)
        request.end()
      })
      assert.equal(answer.status, 400, path)
      assert.equal(JSON.parse(answer.body).error, 'invalid_path', path)
    }
    assert.ok(
      edge.logs.some((line) => /^GET unmatched 400 \d+ms$/.test(line)),
      'logged without the path',
    )
    assert.equal((await fetch(`${edge.base}/health`)).status, 200, 'Edge is still up')
  })
})

describe('Lunko Edge · upstream failures', () => {
  it('answers 502 without the upstream body or URL', async () => {
    const edge = await startEdge()
    edge.upstream.respond = () => ({ status: 500, body: { secret: 'upstream-detail' } })
    const response = await fetch(`${edge.base}/market/global`)
    const text = await response.text()
    edge.server.close()
    assert.equal(response.status, 502)
    assert.ok(!text.includes('upstream-detail'))
    assert.ok(!text.includes('coingecko.com'))
  })
})

describe('Lunko Edge · messaging tokens', () => {
  it('issues short-lived tokens that verify against the published key set', async () => {
    const edge = await startEdge({}, { XMTP_DEV_TOKENS: '1' })
    const issued = await json(await post(`${edge.base}/dev/xmtp-token`, JSON.stringify({ subject: 'device-1' })))
    const jwks = await json(await fetch(`${edge.base}/.well-known/jwks.json`))
    edge.server.close()

    const { payload, protectedHeader } = await jwtVerify(issued.token, createLocalJWKSet(jwks), {
      audience: 'xmtp',
      issuer: 'lunko-edge',
    })
    assert.equal(protectedHeader.alg, 'EdDSA')
    assert.equal(payload.sub, 'device-1')
    assert.equal(payload.scope, 'xmtp:access')
    assert.ok((payload.exp ?? 0) - (payload.iat ?? 0) <= 600)
  })

  it('refuses development tokens in production', () => {
    assert.throws(
      () => loadConfig({ NODE_ENV: 'production', XMTP_DEV_TOKENS: '1', EDGE_JWT_PRIVATE_KEY: 'x' }),
      /must not be enabled in production/,
    )
  })
})
