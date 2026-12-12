import assert from 'node:assert/strict'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { after, before, describe, it } from 'node:test'

import { createEdgeApp } from '../src/app.ts'
import { loadConfig } from '../src/config.ts'
import { REPORT_ENV, REPORT_HEADERS } from './health-report.ts'

const FAKE_KEY = 'helius-test-key-not-real-0000000000'
const KEY_SET = '78751f5d1c591777'
// u64::MAX, as Solana RPC reports `rentEpoch` for rent-exempt accounts. JSON.parse would turn it
// into 18446744073709552000, which the wallet's Rust client cannot read as a u64.
const RPC_ANSWER = '{"jsonrpc":"2.0","id":1,"result":{"context":{"slot":7},"value":{"rentEpoch":18446744073709551615}}}'
const KEY_BYTES = Buffer.from(Array.from({ length: 100 }, (_, index) => index))

interface Call {
  url: string
  method: string
  headers: Record<string, string>
  body: string
}

type Answer = { status: number; body: string | Buffer; headers?: Record<string, string> }

async function startEdge(env: NodeJS.ProcessEnv, answer: (call: Call) => Answer) {
  const calls: Call[] = []
  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    const call: Call = {
      url: String(input),
      method: init?.method ?? 'GET',
      headers: (init?.headers ?? {}) as Record<string, string>,
      body: init?.body ? Buffer.from(init.body as Uint8Array).toString('utf8') : '',
    }
    calls.push(call)
    const { status, body, headers } = answer(call)
    return new Response(typeof body === 'string' ? body : new Uint8Array(body), {
      status,
      headers: headers ?? { 'content-type': 'application/json' },
    })
  }) as typeof fetch
  const logs: string[] = []
  const config = loadConfig({ RATE_LIMIT_PER_MINUTE: '1000', ...env })
  const app = createEdgeApp(config, { fetchImpl, log: (line) => logs.push(line) })
  const server: Server = createServer((req, res) => void app.handle(req, res))
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  return { base, calls, logs, server }
}

const post = (url: string, body: string) =>
  fetch(url, { body, headers: { 'content-type': 'application/json' }, method: 'POST' })
const rpcBody = (method: string) => `{"jsonrpc":"2.0","id":1,"method":"${method}","params":[]}`
const indexerBody = (method: string) =>
  `{"id":"test-account","jsonrpc":"2.0","method":"${method}","params":{"start_seq":18446744073709551615}}`

function keyAnswer(call: Call): Answer {
  const match = /^bytes=(\d+)-(\d+)$/.exec(call.headers.range ?? '')
  if (!call.url.endsWith(`/proving-keys/${KEY_SET}/transfer_confidential_1_2.zopro`)) {
    return { status: 403, body: '<Error>AccessDenied</Error>', headers: { 'content-type': 'application/xml' } }
  }
  if (!match) {
    return { status: 200, body: KEY_BYTES, headers: { 'content-length': String(KEY_BYTES.length) } }
  }
  const first = Number(match[1])
  const last = Math.min(Number(match[2]), KEY_BYTES.length - 1)
  const part = KEY_BYTES.subarray(first, last + 1)
  return {
    status: 206,
    body: part,
    headers: {
      'content-length': String(part.length),
      'content-range': `bytes ${first}-${last}/${KEY_BYTES.length}`,
      'content-type': 'binary/octet-stream',
    },
  }
}

describe('Lunko Edge · private rings', () => {
  let edge: Awaited<ReturnType<typeof startEdge>>

  before(async () => {
    edge = await startEdge({ HELIUS_API_KEY: FAKE_KEY, ...REPORT_ENV }, (call) => {
      if (call.url.includes('/proving-keys/')) return keyAnswer(call)
      if (call.url.includes('/v1/spr/'))
        return { status: 200, body: '{"jsonrpc":"2.0","id":"test-account","result":{"seq":18446744073709551615}}' }
      return { status: 200, body: RPC_ANSWER }
    })
  })

  after(() => edge.server.close())

  it('adds the provider key on the way out and passes the answer through byte for byte', async () => {
    const response = await post(`${edge.base}/spr/devnet/rpc`, rpcBody('getMultipleAccounts'))
    assert.equal(response.status, 200)
    assert.equal(await response.text(), RPC_ANSWER)
    const call = edge.calls.at(-1)
    assert.ok(call)
    assert.equal(new URL(call.url).origin, 'https://beta-devnet.helius-rpc.com')
    assert.equal(new URL(call.url).searchParams.get('api-key'), FAKE_KEY)
    assert.equal(call.body, rpcBody('getMultipleAccounts'))
  })

  it('posts each indexer method to its own path, with the request unchanged', async () => {
    const body = indexerBody('getNullifierQueueElements')
    const response = await post(`${edge.base}/spr/devnet/indexer/getNullifierQueueElements`, body)
    assert.equal(response.status, 200)
    assert.match(await response.text(), /"seq":18446744073709551615/)
    const call = edge.calls.at(-1)
    assert.ok(call)
    const url = new URL(call.url)
    assert.equal(url.origin + url.pathname, 'https://devnet.helius-rpc.com/v1/spr/getNullifierQueueElements')
    assert.equal(url.searchParams.get('api-key'), FAKE_KEY)
    assert.equal(call.body, body)
  })

  it('refuses methods outside the allowlists and an indexer body for another method', async () => {
    const before = edge.calls.length
    assert.equal((await post(`${edge.base}/spr/devnet/rpc`, rpcBody('getClusterNodes'))).status, 403)
    assert.equal(
      (await post(`${edge.base}/spr/devnet/indexer/getIndexerSecrets`, indexerBody('getIndexerSecrets'))).status,
      404,
    )
    assert.equal(
      (await post(`${edge.base}/spr/devnet/indexer/getMerkleProofs`, indexerBody('getUserRecords'))).status,
      400,
    )
    assert.equal((await post(`${edge.base}/spr/mainnet/rpc`, rpcBody('getSlot'))).status, 404)
    assert.equal(edge.calls.length, before)
  })

  it('serves ranged parts of pinned proving keys only', async () => {
    const url = `${edge.base}/spr/keys/proving-keys/${KEY_SET}/transfer_confidential_1_2.zopro`
    const part = await fetch(url, { headers: { range: 'bytes=10-19' } })
    assert.equal(part.status, 206)
    assert.equal(part.headers.get('content-range'), 'bytes 10-19/100')
    assert.equal(part.headers.get('content-type'), 'application/octet-stream')
    assert.deepEqual(Buffer.from(await part.arrayBuffer()), KEY_BYTES.subarray(10, 20))
    assert.equal(edge.calls.at(-1)?.headers.range, 'bytes=10-19')

    const whole = await fetch(url)
    assert.equal(whole.status, 200)
    assert.deepEqual(Buffer.from(await whole.arrayBuffer()), KEY_BYTES)

    assert.equal((await fetch(url, { headers: { range: 'bytes=0-5,10-15' } })).status, 400)
    assert.equal((await fetch(url.replace(KEY_SET, '0000000000000000'))).status, 404)
    assert.equal((await fetch(url.replace('transfer_confidential_1_2', 'missing_key'))).status, 404)
    assert.equal((await fetch(`${edge.base}/spr/keys/proving-keys/${KEY_SET}/..%2Fsecret.zopro`)).status, 404)
  })

  it('keeps the provider key out of logs and health', async () => {
    const health = await (await fetch(`${edge.base}/health`, { headers: REPORT_HEADERS })).text()
    assert.ok(!health.includes(FAKE_KEY))
    assert.match(health, /"privateRings":\{"configured":true/)
    assert.ok(!edge.logs.join('\n').includes(FAKE_KEY))
    assert.ok(edge.logs.includes('spr devnet rpc getMultipleAccounts'))
  })
})

describe('Lunko Edge · private rings · failures', () => {
  it('answers 503 without a provider key and never calls out', async () => {
    const edge = await startEdge({}, () => ({ status: 200, body: RPC_ANSWER }))
    try {
      const response = await post(`${edge.base}/spr/devnet/rpc`, rpcBody('getSlot'))
      assert.equal(response.status, 503)
      assert.equal(((await response.json()) as { error?: string }).error, 'spr_not_configured')
      assert.equal(edge.calls.length, 0)
    } finally {
      edge.server.close()
    }
  })

  it('hides refused keys and answers that echo the key', async () => {
    let echo = false
    const edge = await startEdge({ HELIUS_API_KEY: FAKE_KEY }, () =>
      echo
        ? { status: 400, body: `{"error":"bad request to /?api-key=${FAKE_KEY}"}` }
        : { status: 401, body: `{"error":"invalid api key ${FAKE_KEY}"}` },
    )
    try {
      const refused = await post(`${edge.base}/spr/devnet/rpc`, rpcBody('getSlot'))
      assert.equal(refused.status, 502)
      assert.ok(!(await refused.text()).includes(FAKE_KEY))
      echo = true
      const echoed = await post(`${edge.base}/spr/devnet/indexer/getUserRecords`, indexerBody('getUserRecords'))
      assert.equal(echoed.status, 502)
      assert.ok(!(await echoed.text()).includes(FAKE_KEY))
      assert.ok(!edge.logs.join('\n').includes(FAKE_KEY))
    } finally {
      edge.server.close()
    }
  })

  it('refuses plaintext upstreams outside this machine', () => {
    assert.throws(() => loadConfig({ SPR_DEVNET_RPC_URL: 'http://rpc.example/' }), /SPR_DEVNET_RPC_URL must use https/)
    assert.throws(() => loadConfig({ SPR_PROVING_KEY_SET: '../keys' }), /SPR_PROVING_KEY_SET/)
  })
})
