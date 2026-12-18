import assert from 'node:assert/strict'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { describe, it } from 'node:test'

import { createEdgeApp } from '../src/app.ts'
import { loadConfig } from '../src/config.ts'
import { parseJsonExact } from '../src/http.ts'
import { MemoryNameStore } from '../src/names.ts'
import { MAX_RPC_ANSWER_BYTES, PROVIDER_REST_MS, PUBLIC_CALLS_PER_10S, PUBLIC_REST_MS, PUBLIC_RPC } from '../src/rpc.ts'
import {
  canonicalJson,
  finalizedSlotIn,
  keepFor,
  keepingOf,
  requestKey,
  RpcAnswerCache,
  TRANSACTION_FINAL_TTL_MS,
  TRANSACTION_RECENT_TTL_MS,
} from '../src/rpc-cache.ts'
import { healthReport, REPORT_ENV } from './health-report.ts'

const PROVIDER = 'https://mainnet.provider.invalid/'
const SIG_OLD = '3'.repeat(88)
const SIG_NEW = '4'.repeat(88)
const WALLET = 'So11111111111111111111111111111111111111112'

/** What the provider (or the public endpoint) is asked: one entry per item, with the endpoint. */
interface Asked {
  url: string
  method: string
  params: unknown
}

interface Chain {
  /** The newest finalized slot. */
  finalized: number
  /** Signatures the chain shows, with their slot; a signature not here is not found (yet). */
  transactions: Map<string, number>
  /** The HTTP status of each call, by endpoint and the method of its first item; 200 answers. */
  status: (url: string, method: string) => number
  /** Held answers wait for `release`. */
  hold: boolean
  /** A method the provider answers with a JSON-RPC error. */
  rpcError: string | null
  /** The size of the log every transaction carries. */
  logBytes: number
}

type Item = { id?: unknown; method: string; params?: unknown[] }

function resultOf(chain: Chain, item: Item): unknown {
  const [first] = item.params ?? []
  switch (item.method) {
    case 'getTransaction': {
      const slot = chain.transactions.get(String(first))
      if (slot === undefined) return null
      const meta = {
        computeUnitsConsumed: 18446744073709551615n,
        err: null,
        fee: 5000,
        logMessages: ['x'.repeat(chain.logBytes)],
      }
      return { slot, blockTime: 1_765_000_000, meta, transaction: { signatures: [first] } }
    }
    case 'getSignatureStatuses':
      return {
        context: { slot: chain.finalized + 32 },
        value: (first as string[]).map((signature) => {
          const slot = chain.transactions.get(signature)
          if (slot === undefined) return null
          return { confirmationStatus: slot <= chain.finalized ? 'finalized' : 'confirmed', err: null, slot }
        }),
      }
    case 'getSlot':
      return chain.finalized
    case 'getBalance':
      return { context: { slot: chain.finalized + 32 }, value: 5_000_000 }
    case 'getAccountInfo':
      return { context: { slot: 1 }, value: { lamports: 1, owner: WALLET, rentEpoch: 18446744073709551615n } }
    case 'getSignaturesForAddress':
      return [...chain.transactions].map(([signature, slot]) => ({
        blockTime: 1_765_000_000,
        confirmationStatus: slot <= chain.finalized ? 'finalized' : 'confirmed',
        err: null,
        memo: null,
        signature,
        slot,
      }))
    case 'sendTransaction':
      return SIG_NEW
    default:
      return 1
  }
}

/** The JSON text of a value, with a bigint written as its digits (the way a provider writes a u64). */
const jsonText = (value: unknown) =>
  JSON.stringify(value, (_key, item) => (typeof item === 'bigint' ? `__big${item}` : item)).replace(
    /"__big(\d+)"/g,
    '$1',
  )

async function startEdge(env: Record<string, string> = {}) {
  let clock = Date.parse('2026-12-13T10:00:00.000Z')
  const asked: Asked[] = []
  const chain: Chain = {
    finalized: 1000,
    transactions: new Map(),
    status: () => 200,
    hold: false,
    rpcError: null,
    logBytes: 0,
  }
  const waiting: (() => void)[] = []
  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input)
    const body = JSON.parse(String(init?.body)) as Item | Item[]
    const items = Array.isArray(body) ? body : [body]
    for (const item of items) asked.push({ url, method: item.method, params: item.params })
    if (chain.hold) await new Promise<void>((resolve) => waiting.push(resolve))
    const status = chain.status(url, items[0]?.method ?? '')
    if (status !== 200) return new Response('{"error":"refused"}', { status })
    const answers = items.map((item) =>
      item.method === chain.rpcError
        ? { jsonrpc: '2.0', id: item.id ?? null, error: { code: -32005, message: 'Node is behind' } }
        : { jsonrpc: '2.0', id: item.id ?? null, result: resultOf(chain, item) },
    )
    // A batch comes back in another order than it went: the proxy matches answers by id.
    const text = Array.isArray(body) ? jsonText([...answers].reverse()) : jsonText(answers[0])
    return new Response(text, { headers: { 'content-type': 'application/json' } })
  }) as typeof fetch
  const config = loadConfig({
    RATE_LIMIT_PER_MINUTE: '10000',
    RPC_MAINNET_URL: PROVIDER,
    TRUST_PROXY: '1',
    ...REPORT_ENV,
    ...env,
  })
  const app = createEdgeApp(config, { fetchImpl, log: () => undefined, names: new MemoryNameStore(), now: () => clock })
  const server: Server = createServer((req, res) => void app.handle(req, res))
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  const rpc = async (body: unknown, cluster = 'mainnet', ip = '203.0.113.20') => {
    const response = await fetch(`${base}/rpc/${cluster}`, {
      body: typeof body === 'string' ? body : JSON.stringify(body),
      headers: { 'content-type': 'application/json', 'x-real-ip': ip },
      method: 'POST',
    })
    return { status: response.status, text: await response.text(), retryAfter: response.headers.get('retry-after') }
  }
  return {
    app,
    asked,
    base,
    chain,
    rpc,
    /** Items the provider was asked, by method. */
    provider: (method?: string) => asked.filter((item) => item.url === PROVIDER && (!method || item.method === method)),
    /** Items the public endpoint was asked. */
    publicAsked: () => asked.filter((item) => item.url === PUBLIC_RPC.mainnet),
    advance: (ms: number) => {
      clock += ms
    },
    release: () => {
      chain.hold = false
      for (const resolve of waiting.splice(0)) resolve()
    },
    close: () => server.close(),
  }
}

const call = (method: string, params: unknown[] = [], id: unknown = 1) => ({ jsonrpc: '2.0', id, method, params })
const receiptParams = (signature: string) => [
  signature,
  { commitment: 'confirmed', encoding: 'jsonParsed', maxSupportedTransactionVersion: 1 },
]

describe('Lunko Edge · RPC answers kept in memory: the rules', () => {
  it('keys a request by its cluster, method and params, whatever the key order and the id', () => {
    const a = parseJsonExact('[1,{"b":2,"a":{"y":1.50,"x":18446744073709551615}}]')
    const b = parseJsonExact('[1,{"a":{"x":18446744073709551615,"y":1.50},"b":2}]')
    assert.equal(canonicalJson(a), '[1,{"a":{"x":18446744073709551615,"y":1.50},"b":2}]')
    assert.equal(requestKey('mainnet', 'getBalance', a), requestKey('mainnet', 'getBalance', b))
    assert.notEqual(requestKey('mainnet', 'getBalance', a), requestKey('devnet', 'getBalance', a))
    assert.notEqual(requestKey('mainnet', 'getBalance', a), requestKey('mainnet', 'getAccountInfo', a))
    assert.equal(requestKey('mainnet', 'getSlot', undefined), requestKey('mainnet', 'getSlot', []))
    assert.notEqual(requestKey('mainnet', 'getBalance', ['x']), requestKey('mainnet', 'getBalance', ['y']))
  })

  it('keeps a finalized transaction a day, a confirmed one until its block is finalized, one not shown yet not at all', () => {
    const found = { slot: 900 }
    const confirmed = receiptParams(SIG_OLD)
    assert.deepEqual(keepFor('getTransaction', confirmed, found, 1000), {
      ttlMs: TRANSACTION_FINAL_TTL_MS,
      finalAtSlot: null,
    })
    assert.deepEqual(keepFor('getTransaction', confirmed, { slot: 1001 }, 1000), {
      ttlMs: TRANSACTION_RECENT_TTL_MS,
      finalAtSlot: 1001,
    })
    // Asked for finalized blocks (or with no commitment, the provider's default), it is final already.
    assert.equal(
      keepFor('getTransaction', [SIG_OLD, { commitment: 'finalized' }], { slot: 5000 }, 0).ttlMs,
      TRANSACTION_FINAL_TTL_MS,
    )
    assert.equal(keepFor('getTransaction', [SIG_OLD], { slot: 5000 }, 0).ttlMs, TRANSACTION_FINAL_TTL_MS)
    assert.deepEqual(keepFor('getTransaction', confirmed, null, 1000), { ttlMs: 0, finalAtSlot: null })
    assert.equal(keepFor('getTransaction', confirmed, { slot: 'x' }, 1000).ttlMs, TRANSACTION_RECENT_TTL_MS)
    const notKept = ['getBalance', 'getTokenAccountsByOwner', 'getSignaturesForAddress', 'getSignatureStatuses']
    for (const method of [...notKept, 'getLatestBlockhash', 'sendTransaction']) {
      assert.equal(keepFor(method, [WALLET], { context: { slot: 1 }, value: 1 }, 0).ttlMs, 0, method)
    }
  })

  it('never shares a lookup of a payment or a write, and shares the other reads', () => {
    assert.equal(keepingOf('getTransaction'), 'transaction')
    for (const method of ['getSignatureStatuses', 'getSignaturesForAddress', 'sendTransaction', 'requestAirdrop']) {
      assert.equal(keepingOf(method), 'never', method)
    }
    for (const method of ['getBalance', 'getTokenAccountsByOwner', 'getBlockHeight', 'getLatestBlockhash']) {
      assert.equal(keepingOf(method), 'share', method)
    }
  })

  it('learns the finalized slot from lists of signatures, signature statuses and getSlot', () => {
    const rows = parseJsonExact(
      '[{"slot":950,"confirmationStatus":"finalized"},{"slot":990,"confirmationStatus":"confirmed"},' +
        '{"slot":940,"confirmationStatus":"finalized"},null]',
    )
    assert.equal(finalizedSlotIn('getSignaturesForAddress', [WALLET], rows), 950)
    const statuses = { context: { slot: 1 }, value: [null, { slot: 960, confirmationStatus: 'finalized' }] }
    assert.equal(finalizedSlotIn('getSignatureStatuses', [[SIG_OLD]], statuses), 960)
    assert.equal(finalizedSlotIn('getSlot', [{ commitment: 'finalized' }], 1000), 1000)
    assert.equal(finalizedSlotIn('getSlot', [], 1000), 1000, 'finalized is the default commitment')
    assert.equal(finalizedSlotIn('getSlot', [{ commitment: 'confirmed' }], 1000), null)
    assert.equal(
      finalizedSlotIn('getSignaturesForAddress', [WALLET], [{ slot: 990, confirmationStatus: 'confirmed' }]),
      null,
    )
    assert.equal(finalizedSlotIn('getBalance', [WALLET], { context: { slot: 1 }, value: 5 }), null)
    assert.equal(
      finalizedSlotIn('getSignaturesForAddress', [WALLET], [{ slot: -1, confirmationStatus: 'finalized' }]),
      null,
    )
  })

  it('serves an answer while fresh, makes it final once the finalized slot passes, and bounds the memory', () => {
    let now = 0
    const cache = new RpcAnswerCache(() => now, { maxBytes: 1000, maxEntries: 3, maxEntryBytes: 600 })
    cache.store('recent', '{"slot":1001}', { ttlMs: 5000, finalAtSlot: 1001 })
    assert.equal(cache.lookup('recent', 1000), '{"slot":1001}')
    now = 6000
    assert.equal(cache.lookup('recent', 1000), undefined, 'expired, and its block is not finalized yet')
    assert.equal(cache.waitingSlot('recent'), 1001)
    assert.equal(cache.lookup('recent', 1001), '{"slot":1001}', 'final now')
    now += TRANSACTION_FINAL_TTL_MS - 1
    assert.equal(cache.lookup('recent', 0), '{"slot":1001}', 'kept a day from then')

    cache.store('big', 'x'.repeat(600), { ttlMs: 1000, finalAtSlot: null })
    assert.equal(cache.lookup('big', 0), undefined, 'an answer over the entry cap is not kept')
    for (const key of ['a', 'b', 'c']) cache.store(key, 'y'.repeat(100), { ttlMs: 60_000, finalAtSlot: null })
    assert.equal(cache.size, 3)
    assert.equal(cache.lookup('recent', 0), undefined, 'the least recently used left for three newer ones')
    cache.store('d', 'z'.repeat(400), { ttlMs: 60_000, finalAtSlot: null })
    assert.ok(cache.bytes <= 1000)
    assert.equal(cache.lookup('a', 0), undefined, 'and the next one, for the bytes')
  })
})

describe('Lunko Edge · /rpc/:cluster answers kept in memory', () => {
  it('reads a finalized payment once, whatever the id or the key order of the next reader', async () => {
    const edge = await startEdge()
    try {
      edge.chain.transactions.set(SIG_OLD, 900)
      const first = await edge.rpc(call('getTransaction', receiptParams(SIG_OLD), 'kit-1'))
      assert.equal(first.status, 200)
      await edge.app.rpc.settled()
      // Mia asks with the keys in another order and her own id.
      const mia = await edge.rpc(
        '{"jsonrpc":"2.0","id":1,"method":"getTransaction","params":["' +
          SIG_OLD +
          '",{"encoding":"jsonParsed","commitment":"confirmed","maxSupportedTransactionVersion":1}]}',
      )
      assert.equal(JSON.parse(mia.text).id, 1)
      assert.deepEqual(JSON.parse(mia.text).result, JSON.parse(first.text).result)
      edge.advance(TRANSACTION_RECENT_TTL_MS + 1000)
      await edge.rpc(call('getTransaction', receiptParams(SIG_OLD), 7))
      edge.advance(TRANSACTION_FINAL_TTL_MS - 60_000)
      await edge.rpc(call('getTransaction', receiptParams(SIG_OLD), 8))
      assert.equal(edge.provider('getTransaction').length, 1, 'one call for four readers over a day')
      assert.equal(edge.provider('getSlot').length, 1, 'the finalized slot, read once')
    } finally {
      edge.close()
    }
  })

  it('keeps the payments of an Activity list a day from their first read, with no call of its own', async () => {
    const edge = await startEdge()
    try {
      edge.chain.transactions.set(SIG_OLD, 900)
      // The list says the payment's block is finalized; the row's read is final at once.
      await edge.rpc(call('getSignaturesForAddress', [WALLET, { commitment: 'confirmed', limit: 25 }]))
      await edge.rpc(call('getTransaction', receiptParams(SIG_OLD)))
      edge.advance(TRANSACTION_RECENT_TTL_MS + 60_000)
      await edge.rpc(call('getTransaction', receiptParams(SIG_OLD)))
      await edge.app.rpc.settled()
      assert.equal(edge.provider('getTransaction').length, 1)
      assert.equal(edge.provider('getSlot').length, 0)
    } finally {
      edge.close()
    }
  })

  it('asks the network at every look while a payment does not show, and keeps it once found', async () => {
    const edge = await startEdge()
    try {
      const look = async () => JSON.parse((await edge.rpc(call('getTransaction', receiptParams(SIG_NEW)))).text).result
      assert.equal(await look(), null)
      // A receipt looks again 2 s later: a payment that landed in between shows at once.
      edge.advance(2_000)
      edge.chain.transactions.set(SIG_NEW, 1040)
      assert.equal((await look()).slot, 1040)
      assert.equal(edge.provider('getTransaction').length, 2)
      // Confirmed, not finalized: kept a few seconds, then asked again. The finalized slot is read at most
      // every 10 seconds; once it reaches the payment's slot, the payment stays.
      await edge.app.rpc.settled()
      edge.advance(TRANSACTION_RECENT_TTL_MS)
      edge.chain.finalized = 1040
      await look()
      assert.equal(edge.provider('getTransaction').length, 3)
      assert.equal(edge.provider('getSlot').length, 1, 'not read again within 10 seconds')
      edge.advance(10_000)
      await look()
      await edge.app.rpc.settled()
      assert.equal(edge.provider('getTransaction').length, 4)
      assert.equal(edge.provider('getSlot').length, 2)
      edge.advance(10_000)
      await look()
      edge.advance(3_600_000)
      await look()
      assert.equal(edge.provider('getTransaction').length, 4, 'final once the finalized slot reached its slot')
    } finally {
      edge.close()
    }
  })

  it('shares a call only among the same requests of one item, never a lookup of a payment or a write', async () => {
    const edge = await startEdge()
    try {
      edge.chain.transactions.set(SIG_OLD, 900)
      edge.chain.hold = true
      const list = [WALLET, { commitment: 'confirmed', limit: 25 }]
      const balance = [WALLET, { commitment: 'confirmed' }]
      const blockhash = [{ commitment: 'confirmed' }]
      const balances = Array.from({ length: 5 }, (_, id) => edge.rpc(call('getBalance', balance, id)))
      const others = [
        ...[1, 2, 3].map((id) => edge.rpc(call('getSignaturesForAddress', list, id))),
        ...[1, 2].map((id) => edge.rpc(call('getSignatureStatuses', [[SIG_OLD]], id))),
        ...[1, 2].map((id) => edge.rpc(call('getTransaction', receiptParams(SIG_OLD), id))),
        // Two batches the same, and a request of one item the same as one of their items.
        ...[1, 2].map(() => edge.rpc([call('getBalance', balance, 'a'), call('getLatestBlockhash', blockhash, 'b')])),
        edge.rpc(call('getLatestBlockhash', blockhash)),
        ...[1, 2].map((id) => edge.rpc(call('sendTransaction', ['AQID'], id))),
      ]
      // Until the four later balances joined the first one, and every other item is at the provider.
      for (let wait = 0; edge.app.rpc.shared < 4 || edge.asked.length < 15; wait += 1) {
        assert.ok(wait < 400, 'the requests reached the proxy')
        await new Promise((resolve) => setTimeout(resolve, 5))
      }
      edge.release()
      const answers = await Promise.all(balances)
      assert.deepEqual(
        answers.map((answer) => JSON.parse(answer.text).id),
        [0, 1, 2, 3, 4],
      )
      assert.ok((await Promise.all(others)).every((answer) => answer.status === 200))
      assert.equal(edge.app.rpc.shared, 4)
      assert.equal(edge.provider('getBalance').length, 3, 'one for the five alone, one per batch')
      assert.equal(edge.provider('getLatestBlockhash').length, 3)
      assert.equal(edge.provider('getSignaturesForAddress').length, 3)
      assert.equal(edge.provider('getSignatureStatuses').length, 2)
      assert.equal(edge.provider('getTransaction').length, 2)
      assert.equal(edge.provider('sendTransaction').length, 2)
    } finally {
      edge.close()
    }
  })

  it('reads an account afresh every time, and keeps a payment apart for each cluster', async () => {
    const edge = await startEdge()
    try {
      // While a stock order fills, the app reads the balance every 1.5 s: each read asks the network.
      const balance = () => edge.rpc(call('getBalance', [WALLET, { commitment: 'confirmed' }]))
      await balance()
      edge.advance(1_500)
      await balance()
      assert.equal(edge.provider('getBalance').length, 2)
      edge.chain.transactions.set(SIG_OLD, 900)
      await edge.rpc(call('getTransaction', receiptParams(SIG_OLD)))
      await edge.rpc(call('getTransaction', receiptParams(SIG_OLD)))
      assert.equal(edge.provider('getTransaction').length, 1)
      await edge.rpc(call('getTransaction', receiptParams(SIG_OLD)), 'devnet')
      const devnet = edge.asked.filter((item) => item.url === PUBLIC_RPC.devnet && item.method === 'getTransaction')
      assert.equal(devnet.length, 1, 'devnet is asked apart')
    } finally {
      edge.close()
    }
  })

  it('passes an error on and keeps none of it', async () => {
    const edge = await startEdge()
    try {
      edge.chain.transactions.set(SIG_OLD, 900)
      const payment = () => edge.rpc(call('getTransaction', receiptParams(SIG_OLD)))
      // An error the provider answers in JSON-RPC reaches the asker as it came.
      edge.chain.rpcError = 'getTransaction'
      const refused = await payment()
      assert.equal(refused.status, 200)
      assert.deepEqual(JSON.parse(refused.text), {
        jsonrpc: '2.0',
        id: 1,
        error: { code: -32005, message: 'Node is behind' },
      })
      // A provider that fails answers 502, and the next request asks again.
      edge.chain.rpcError = null
      edge.chain.status = () => 500
      assert.equal((await payment()).status, 502)
      edge.chain.status = () => 200
      assert.equal(JSON.parse((await payment()).text).result.slot, 900)
      assert.equal(edge.provider('getTransaction').length, 3)
    } finally {
      edge.close()
    }
  })

  it('answers a batch in its own order and ids, asking only for what is not kept', async () => {
    const edge = await startEdge()
    try {
      edge.chain.transactions.set(SIG_OLD, 900)
      await edge.rpc(call('getTransaction', receiptParams(SIG_OLD)))
      await edge.app.rpc.settled()
      const before = edge.asked.length
      const answer = await edge.rpc([
        call('getTransaction', receiptParams(SIG_OLD), 'a'),
        call('getBalance', [WALLET], 'b'),
        call('getBalance', [WALLET], 'c'),
        call('getSlot', [], 'd'),
      ])
      const items = JSON.parse(answer.text) as { id: string; result: unknown }[]
      assert.deepEqual(
        items.map((item) => item.id),
        ['a', 'b', 'c', 'd'],
      )
      assert.equal((items[0]?.result as { slot: number }).slot, 900)
      assert.deepEqual(items[1]?.result, items[2]?.result)
      const asked = edge.asked.slice(before).map((item) => item.method)
      assert.deepEqual(asked.sort(), ['getBalance', 'getBalance', 'getSlot'], 'only the kept payment stays home')
    } finally {
      edge.close()
    }
  })

  it('passes every number in its exact text, from the provider and from memory', async () => {
    const edge = await startEdge()
    try {
      const account = await edge.rpc(call('getAccountInfo', [WALLET, { encoding: 'base64' }]))
      assert.match(account.text, /"rentEpoch":18446744073709551615[,}]/)
      edge.chain.transactions.set(SIG_OLD, 900)
      await edge.rpc(call('getTransaction', receiptParams(SIG_OLD)))
      const kept = await edge.rpc(call('getTransaction', receiptParams(SIG_OLD), 2))
      assert.match(kept.text, /"computeUnitsConsumed":18446744073709551615[,}]/)
      assert.equal(edge.provider('getTransaction').length, 1, 'the second answer came from memory')
    } finally {
      edge.close()
    }
  })

  it('answers 502 rather than pass on more than 4 MiB, however much of it comes from memory', async () => {
    const edge = await startEdge()
    try {
      // Nine payments of 480 KiB, read one by one: each one is kept.
      edge.chain.logBytes = 480 * 1024
      const signatures = Array.from({ length: 9 }, (_, index) => String.fromCharCode(65 + index).repeat(88))
      for (const signature of signatures) {
        edge.chain.transactions.set(signature, 900)
        assert.equal((await edge.rpc(call('getTransaction', receiptParams(signature)))).status, 200)
      }
      const calls = edge.provider('getTransaction').length
      const batch = (count: number) =>
        edge.rpc(
          signatures.slice(0, count).map((signature, id) => call('getTransaction', receiptParams(signature), id)),
        )
      const eight = await batch(8)
      assert.equal(eight.status, 200)
      assert.ok(Buffer.byteLength(eight.text) < MAX_RPC_ANSWER_BYTES)
      const nine = await batch(9)
      assert.equal(nine.status, 502)
      assert.equal(JSON.parse(nine.text).error, 'upstream_too_large')
      assert.equal(edge.provider('getTransaction').length, calls, 'both batches came from memory')
    } finally {
      edge.close()
    }
  })

  it('charges the Solana limit only for what goes to the provider: no kept answer, no joined call, no signed transaction', async () => {
    const edge = await startEdge()
    try {
      edge.chain.transactions.set(SIG_OLD, 900)
      const charged: number[] = []
      const forward = (body: unknown) => edge.app.rpc.forward('mainnet', body, (reads) => charged.push(reads))
      await forward(call('getTransaction', receiptParams(SIG_OLD)))
      await edge.app.rpc.settled()
      await forward(call('getTransaction', receiptParams(SIG_OLD), 2))
      assert.deepEqual(charged, [1], 'a kept answer is not charged')
      await forward([
        call('getTransaction', receiptParams(SIG_OLD), 1),
        call('getBalance', [WALLET], 2),
        call('sendTransaction', ['AQID'], 3),
      ])
      assert.deepEqual(charged, [1, 1], 'of a batch, only the read that goes out')
      await forward(call('sendTransaction', ['AQID']))
      assert.deepEqual(charged, [1, 1], 'a signed transaction alone is not charged at all')
      // Two lookups at once: the second joins the first one's call.
      await Promise.all([forward(call('getBalance', [WALLET])), forward(call('getBalance', [WALLET], 2))])
      assert.deepEqual(charged, [1, 1, 1])
      // A refused request leaves no call behind for others to join: the next one goes out and is answered.
      await assert.rejects(
        edge.app.rpc.forward('mainnet', call('getBalance', [WALLET]), () => {
          throw new Error('limited')
        }),
        /limited/,
      )
      const before = edge.provider('getBalance').length
      assert.equal(JSON.parse((await forward(call('getBalance', [WALLET]))).toString()).result.value, 5_000_000)
      assert.equal(edge.provider('getBalance').length, before + 1)
    } finally {
      edge.close()
    }
  })

  it('still charges every request against the client limit, kept or not', async () => {
    const edge = await startEdge({ RATE_LIMIT_PER_MINUTE: '2' })
    try {
      edge.chain.transactions.set(SIG_OLD, 900)
      const payment = () => edge.rpc(call('getTransaction', receiptParams(SIG_OLD)))
      assert.equal((await payment()).status, 200)
      assert.equal((await payment()).status, 200)
      assert.equal((await payment()).status, 429)
      assert.equal(edge.provider('getTransaction').length, 1)
    } finally {
      edge.close()
    }
  })
})

describe('Lunko Edge · /rpc/:cluster when the provider refuses', () => {
  for (const status of [429, 402]) {
    it(`sends light reads to the public endpoint after a ${status}, and nothing else`, async () => {
      const edge = await startEdge()
      try {
        edge.chain.status = (url) => (url === PROVIDER ? status : 200)
        const balance = await edge.rpc(call('getBalance', [WALLET, { commitment: 'confirmed' }]))
        assert.equal(balance.status, 200)
        assert.equal(JSON.parse(balance.text).result.value, 5_000_000)
        assert.equal(edge.publicAsked().length, 1)
        // A heavy read has nowhere else to go.
        const payment = await edge.rpc(call('getTransaction', receiptParams(SIG_OLD)))
        assert.equal(payment.status, status === 429 ? 503 : 502)
        assert.equal(JSON.parse(payment.text).error, 'upstream_unavailable')
        assert.ok(!payment.text.includes('provider.invalid') && !payment.text.includes('api.mainnet'))
        assert.equal(edge.publicAsked().length, 1)
        // While the provider rests, light reads skip it.
        const providerCalls = edge.provider().length
        await edge.rpc(call('getLatestBlockhash', [{ commitment: 'confirmed' }]))
        await edge.rpc(call('getAccountInfo', [WALLET, { encoding: 'base64' }]))
        assert.equal(edge.provider().length, providerCalls)
        assert.equal(edge.publicAsked().length, 3)
        // After the rest the provider is asked first again.
        edge.advance(PROVIDER_REST_MS)
        edge.chain.status = () => 200
        await edge.rpc(call('getLatestBlockhash', [{ commitment: 'confirmed' }]))
        assert.equal(edge.provider().length, providerCalls + 1)
        assert.equal(edge.publicAsked().length, 3)
      } finally {
        edge.close()
      }
    })
  }

  it('never asks the public endpoint for a signature status: the app sees the provider refuse', async () => {
    const edge = await startEdge()
    try {
      // The provider refuses the status for its rate limit and lets the block height through: a public
      // node behind it would show the payment missing past a height it has not reached itself.
      edge.chain.transactions.set(SIG_NEW, 1040)
      edge.chain.status = (url, method) => (url === PROVIDER && method === 'getSignatureStatuses' ? 429 : 200)
      assert.equal((await edge.rpc(call('getBlockHeight', [{ commitment: 'confirmed' }]))).status, 200)
      const status = () => edge.rpc(call('getSignatureStatuses', [[SIG_NEW], { searchTransactionHistory: true }]))
      const refused = await status()
      assert.equal(refused.status, 503)
      assert.equal(JSON.parse(refused.text).error, 'upstream_unavailable')
      // While the provider rests, the next look goes to the provider all the same.
      edge.chain.status = () => 200
      const found = JSON.parse((await status()).text).result.value[0]
      assert.equal(found.confirmationStatus, 'confirmed')
      assert.equal(edge.provider('getSignatureStatuses').length, 2)
      assert.equal(edge.publicAsked().length, 0)
    } finally {
      edge.close()
    }
  })

  it('keeps its own limit for the public endpoint, and leaves it alone after its own 429', async () => {
    const edge = await startEdge()
    try {
      edge.chain.status = (url) => (url === PROVIDER ? 429 : 200)
      const statuses: number[] = []
      for (let index = 0; index <= PUBLIC_CALLS_PER_10S; index += 1) {
        statuses.push((await edge.rpc(call('getBalance', [`${index}`]))).status)
      }
      assert.equal(edge.publicAsked().length, PUBLIC_CALLS_PER_10S)
      assert.deepEqual(statuses.slice(-2), [200, 503], 'past our own limit the answer is the provider refusal')
      edge.advance(10_000)
      edge.chain.status = () => 429
      assert.equal((await edge.rpc(call('getBalance', ['x']))).status, 503)
      const publicCalls = edge.publicAsked().length
      await edge.rpc(call('getBalance', ['y']))
      assert.equal(edge.publicAsked().length, publicCalls, 'the public endpoint rests after its own 429')
      edge.advance(PUBLIC_REST_MS)
      edge.chain.status = (url) => (url === PROVIDER ? 429 : 200)
      assert.equal((await edge.rpc(call('getBalance', ['z']))).status, 200)
    } finally {
      edge.close()
    }
  })

  it('has no public fallback when the provider is the public endpoint', async () => {
    const edge = await startEdge({ RPC_MAINNET_URL: PUBLIC_RPC.mainnet })
    try {
      edge.chain.status = () => 429
      assert.equal((await edge.rpc(call('getBalance', [WALLET]))).status, 503)
      assert.equal(edge.asked.length, 1)
    } finally {
      edge.close()
    }
  })

  it('counts calls, items, the public endpoint and the memory in the full health report, without addresses', async () => {
    const edge = await startEdge()
    try {
      edge.chain.transactions.set(SIG_OLD, 900)
      await edge.rpc(call('getTransaction', receiptParams(SIG_OLD)))
      await edge.app.rpc.settled()
      await edge.rpc(call('getTransaction', receiptParams(SIG_OLD)))
      const report = (await healthReport(edge.base)).rpc
      assert.equal(report.calls.mainnet, 2, 'the payment and the finalized slot')
      assert.equal(report.items.mainnet, 2)
      assert.equal(report.cache.hits, 1)
      assert.equal(report.cache.entries, 1)
      assert.deepEqual(report.publicEndpoint.mainnet, { calls: 0, failures: 0, refused: 0 })
      const text = JSON.stringify(report)
      assert.ok(!text.includes(SIG_OLD) && !text.includes('invalid') && !text.includes('https'))
      const open = await (await fetch(`${edge.base}/health`)).json()
      assert.deepEqual(open, { status: 'ok', version: '0.3.19' }, 'the public answer is unchanged')
    } finally {
      edge.close()
    }
  })

  it('answers 502 to an answer with neither a result nor an error, and keeps nothing of it', async () => {
    const broken = await startBrokenEdge()
    try {
      assert.equal((await broken.rpc(call('getBalance', [WALLET]))).status, 502)
      assert.equal((await broken.rpc(call('getBalance', [WALLET]))).status, 502)
      assert.equal(broken.calls(), 2)
    } finally {
      broken.close()
    }
  })
})

/** An Edge whose provider answers every request with a body that is not a JSON-RPC answer. */
async function startBrokenEdge() {
  let calls = 0
  const fetchImpl = (async () => {
    calls += 1
    return new Response('{"jsonrpc":"2.0","id":0}', { headers: { 'content-type': 'application/json' } })
  }) as typeof fetch
  const app = createEdgeApp(loadConfig({ RPC_MAINNET_URL: PROVIDER, RATE_LIMIT_PER_MINUTE: '1000' }), {
    fetchImpl,
    log: () => undefined,
    names: new MemoryNameStore(),
  })
  const server: Server = createServer((req, res) => void app.handle(req, res))
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  return {
    calls: () => calls,
    rpc: async (body: unknown) => {
      const response = await fetch(`${base}/rpc/mainnet`, {
        body: JSON.stringify(body),
        headers: { 'content-type': 'application/json' },
        method: 'POST',
      })
      return { status: response.status }
    },
    close: () => server.close(),
  }
}
