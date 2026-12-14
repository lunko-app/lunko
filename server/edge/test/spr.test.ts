import assert from 'node:assert/strict'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { after, before, describe, it } from 'node:test'

import { createEdgeApp } from '../src/app.ts'
import { loadConfig } from '../src/config.ts'
import { HttpError } from '../src/http.ts'
import { SprProxy } from '../src/spr.ts'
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

describe('Lunko Edge · private rings under the per-minute limit', () => {
  const batch = (n: number) =>
    JSON.stringify(
      Array.from({ length: n }, (_, id) => ({ jsonrpc: '2.0', id, method: 'getMultipleAccounts', params: [] })),
    )

  it('charges a batch of N as N requests, before anything goes out', async () => {
    const edge = await startEdge({ HELIUS_API_KEY: FAKE_KEY, RATE_LIMIT_PER_MINUTE: '8' }, () => ({
      status: 200,
      body: RPC_ANSWER,
    }))
    try {
      assert.equal((await post(`${edge.base}/spr/devnet/rpc`, batch(5))).status, 200)
      const refused = await post(`${edge.base}/spr/devnet/rpc`, batch(5))
      assert.equal(refused.status, 429, 'five more do not fit in what is left of eight')
      assert.ok(Number(refused.headers.get('retry-after')) >= 1)
      assert.equal(edge.calls.length, 1, 'the refused batch never reached the provider')
      // The refused batch took only its own request: two single ones still fit.
      assert.equal((await post(`${edge.base}/spr/devnet/rpc`, rpcBody('getSlot'))).status, 200)
      assert.equal((await post(`${edge.base}/spr/devnet/rpc`, rpcBody('getSlot'))).status, 200)
      assert.equal((await post(`${edge.base}/spr/devnet/rpc`, rpcBody('getSlot'))).status, 429)
      assert.equal(edge.calls.length, 3)
    } finally {
      edge.server.close()
    }
  })

  it('counts the private rings and devnet in the limit every Solana provider call shares, never a signed transaction', async () => {
    const edge = await startEdge({ HELIUS_API_KEY: FAKE_KEY, RATE_LIMIT_PER_MINUTE: '4' }, () => ({
      status: 200,
      body: RPC_ANSWER,
    }))
    const nameCheck = (handle: string) =>
      fetch(`${edge.base}/names/check`, {
        body: JSON.stringify({ handle }),
        headers: { 'content-type': 'application/json' },
        method: 'POST',
      })
    try {
      assert.equal(
        (await post(`${edge.base}/spr/devnet/indexer/getUserRecords`, indexerBody('getUserRecords'))).status,
        200,
      )
      assert.equal((await post(`${edge.base}/spr/devnet/rpc`, rpcBody('getSlot'))).status, 200)
      assert.notEqual((await post(`${edge.base}/rpc/devnet`, rpcBody('getSlot'))).status, 429)
      // Three of four used on devnet and the private rings: one new .skr name lookup on mainnet is left.
      assert.notEqual((await nameCheck('nadiya_first')).status, 429)
      const over = await nameCheck('nadiya_second')
      assert.deepEqual(
        [over.status, ((await over.json()) as { message?: string }).message],
        [429, 'too many Solana reads from this network'],
      )
      // A signed transaction counts only in the read limit, which has one left.
      const calls = edge.calls.length
      assert.equal((await post(`${edge.base}/spr/devnet/rpc`, rpcBody('sendTransaction'))).status, 200)
      assert.equal(edge.calls.length, calls + 1)
    } finally {
      edge.server.close()
    }
  })

  it('takes no batch on the indexer route: one request for the method in the path', async () => {
    const edge = await startEdge({ HELIUS_API_KEY: FAKE_KEY }, () => ({ status: 200, body: '{}' }))
    try {
      const body = `[${indexerBody('getUserRecords')},${indexerBody('getUserRecords')}]`
      const refused = await post(`${edge.base}/spr/devnet/indexer/getUserRecords`, body)
      assert.equal(refused.status, 400)
      assert.equal(((await refused.json()) as { error?: string }).error, 'method_mismatch')
      assert.equal(edge.calls.length, 0)
    } finally {
      edge.server.close()
    }
  })
})

describe('Lunko Edge · proving-key downloads that hang', () => {
  const FILE = 'transfer_confidential_1_2.zopro'
  const TIMEOUTS = { headersMs: 200, stallMs: 200 }

  /** A key host that answers through `body`, and stops (as fetch does) when Edge gives up on it. */
  async function keyHost(answer: (signal: AbortSignal) => Promise<Response>) {
    const config = loadConfig({ HELIUS_API_KEY: FAKE_KEY })
    const fetchImpl = (async (_input: string | URL | Request, init?: RequestInit) =>
      answer(init?.signal as AbortSignal)) as typeof fetch
    const proxy = new SprProxy(config.spr, fetchImpl, () => undefined, TIMEOUTS)
    // As Edge answers: an error before the headers is a status; after them the connection is cut.
    const server = createServer((req, res) => {
      proxy.provingKey(config.spr.provingKeys.set, FILE, req.headers.range, res).catch((error: unknown) => {
        if (!res.headersSent) res.writeHead(error instanceof HttpError ? error.status : 500).end()
      })
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/key`
    return { proxy, server, url }
  }

  /** A body that sends `chunks` parts `everyMs` apart, then ends or, with `stall`, goes quiet. */
  function slowBody(signal: AbortSignal, chunks: number, everyMs: number, stall = false) {
    let timer: NodeJS.Timeout | undefined
    return new ReadableStream<Uint8Array>({
      start(controller) {
        signal.addEventListener('abort', () => {
          clearTimeout(timer)
          controller.error(new DOMException('This operation was aborted', 'AbortError'))
        })
        let sent = 0
        const next = () => {
          if (sent === chunks) {
            if (!stall) controller.close()
            return
          }
          controller.enqueue(new Uint8Array(10).fill(sent))
          sent += 1
          timer = setTimeout(next, everyMs)
        }
        next()
      },
    })
  }

  it('answers 504 when the key host does not start to answer in time', async () => {
    const host = await keyHost(
      (signal) =>
        new Promise((_, reject) =>
          signal.addEventListener('abort', () => reject(new DOMException('This operation was aborted', 'AbortError'))),
        ),
    )
    try {
      const started = performance.now()
      const response = await fetch(host.url)
      assert.equal(response.status, 504)
      assert.ok(performance.now() - started < 2000)
      assert.equal(host.proxy.failures.keys, 1)
    } finally {
      host.server.close()
    }
  })

  it('lets a download take longer than either bound while bytes keep coming, and cuts one that stops', async () => {
    let stall = false
    const host = await keyHost(
      async (signal) =>
        new Response(slowBody(signal, 6, 60, stall), {
          status: 200,
          headers: { 'content-type': 'application/octet-stream' },
        }),
    )
    try {
      const started = performance.now()
      const whole = await fetch(host.url)
      assert.equal(whole.status, 200)
      assert.equal(Buffer.from(await whole.arrayBuffer()).length, 60)
      assert.ok(performance.now() - started > TIMEOUTS.stallMs, 'longer than the stall bound in all')
      assert.equal(host.proxy.failures.keys, 0)

      stall = true
      const cut = await fetch(host.url)
      assert.equal(cut.status, 200)
      await assert.rejects(cut.arrayBuffer(), 'the connection is cut once no byte came for the stall bound')
      // Edge counts the failure once its side of the pipe has closed too.
      for (let wait = 0; wait < 50 && host.proxy.failures.keys === 0; wait += 1) {
        await new Promise((resolve) => setTimeout(resolve, 10))
      }
      assert.equal(host.proxy.failures.keys, 1)
    } finally {
      host.server.close()
    }
  })
})
