import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { describe, it } from 'node:test'

import { createEdgeApp, READ_ROUTE, SIGN_IN_PATHS } from '../src/app.ts'
import { loadConfig } from '../src/config.ts'
import { fakeMainnet, MAINNET } from './fake-mainnet.ts'
import { getJson, startEdge, type Edge } from './fake-providers.ts'

// Signing in and the account, the app's reads (market, RPC, private rings) and everything else count per
// network in limits of their own, so a burst of one kind never starves another. Every uncached read of
// Solana mainnet also counts in one limit all routes share.

const LIMIT = 3
const FEEDBACK_ENV = {
  TELEGRAM_FEEDBACK_BOT_TOKEN: `7000000002:${'B'.repeat(35)}`,
  TELEGRAM_FEEDBACK_CHAT_ID: '-1001234567890',
}

/** Each route's own answer to an empty request: its method, status and error code. */
const OWN_ANSWER: Record<string, { method: 'GET' | 'POST'; status: number; error?: string }> = {
  '/auth/challenge': { method: 'POST', status: 200 },
  '/auth/messaging-token': { method: 'POST', status: 400, error: 'invalid_nonce' },
  '/names': { method: 'POST', status: 400, error: 'invalid_handle' },
  '/names/check': { method: 'POST', status: 400, error: 'invalid_handle' },
  '/names/pow': { method: 'GET', status: 200 },
  '/inbox/bind': { method: 'POST', status: 400, error: 'invalid_nonce' },
  '/wallet/challenge': { method: 'POST', status: 200 },
  '/wallet/bind': { method: 'POST', status: 400, error: 'invalid_address' },
  '/seeker/challenge': { method: 'POST', status: 400, error: 'invalid_for' },
  '/names/inbox': { method: 'POST', status: 400, error: 'invalid_handle' },
  '/names/find': { method: 'POST', status: 400, error: 'invalid_handle' },
  '/names/findable': { method: 'POST', status: 400, error: 'invalid_nonce' },
  '/names/seeker': { method: 'POST', status: 400, error: 'invalid_handle' },
  '/names/wallet': { method: 'POST', status: 400, error: 'invalid_handle' },
  '/wallet/unbind': { method: 'POST', status: 400, error: 'invalid_nonce' },
  '/wallet/seeker-badge': { method: 'POST', status: 400, error: 'invalid_show' },
  '/account/delete': { method: 'POST', status: 400, error: 'invalid_handle' },
  '/reports': { method: 'POST', status: 400, error: 'invalid_report' },
  '/feedback': { method: 'POST', status: 400, error: 'invalid_nonce' },
}

const call = (edge: Edge, path: string, ip: string) => {
  const { method } = OWN_ANSWER[path] ?? { method: 'POST' }
  return getJson(edge, path, {
    method,
    headers: { 'x-real-ip': ip, ...(method === 'POST' ? { 'content-type': 'application/json' } : {}) },
    ...(method === 'POST' ? { body: '{}' } : {}),
  })
}

const challenge = (edge: Edge, ip: string) =>
  getJson(edge, '/auth/challenge', { method: 'POST', headers: { 'x-real-ip': ip } })
/** A request in the general limit: the stock list. */
const marketRead = (edge: Edge, ip: string) => getJson(edge, '/swap/equities', { headers: { 'x-real-ip': ip } })
/** A request in the read limit: one price. */
const priceRead = (edge: Edge, ip: string) =>
  getJson(edge, '/market/price?ids=solana&vs=usd', { headers: { 'x-real-ip': ip } })
const rpcRead = (edge: Edge, ip: string, cluster: string, calls = 1) =>
  getJson(edge, `/rpc/${cluster}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-real-ip': ip },
    body: JSON.stringify(
      calls === 1
        ? { jsonrpc: '2.0', id: 1, method: 'getBalance', params: [] }
        : Array.from({ length: calls }, (_, id) => ({ jsonrpc: '2.0', id, method: 'getBalance', params: [] })),
    ),
  })

describe('Lunko Edge · sign-in limit', () => {
  it('signs in after a burst of market reads has used up the general limit of the same network', async () => {
    const edge = await startEdge({ RATE_LIMIT_PER_MINUTE: String(LIMIT), TRUST_PROXY: '1' })
    try {
      const ip = '198.51.100.7'
      const reads = []
      for (let i = 0; i < LIMIT + 2; i += 1) reads.push((await marketRead(edge, ip)).status)
      assert.deepEqual(reads, [200, 200, 200, 429, 429])
      const signIn = await challenge(edge, ip)
      assert.equal(signIn.status, 200)
      assert.equal(typeof signIn.body.nonce, 'string')
    } finally {
      edge.server.close()
    }
  })

  it('reads the market after a burst of sign-ins, and still limits each kind per network', async () => {
    const edge = await startEdge({ RATE_LIMIT_PER_MINUTE: String(LIMIT), TRUST_PROXY: '1' })
    try {
      const ip = '198.51.100.8'
      const signIns = []
      for (let i = 0; i < LIMIT + 1; i += 1) signIns.push((await challenge(edge, ip)).status)
      assert.deepEqual(signIns, [200, 200, 200, 429], 'sign-in keeps a limit')
      assert.ok(Number(await retryAfter(edge, ip)) >= 1)
      assert.equal((await marketRead(edge, ip)).status, 200, 'its own reads are untouched')
      // Another network has both limits whole.
      assert.equal((await challenge(edge, '203.0.113.9')).status, 200)
      // The same IPv6 /64 is one network for sign-in too.
      const v6 = []
      for (let i = 1; i <= LIMIT + 1; i += 1) v6.push((await challenge(edge, `2001:db8:1:2::${i}`)).status)
      assert.deepEqual(v6, [200, 200, 200, 429])
    } finally {
      edge.server.close()
    }
  })

  it('counts RPC and market reads in a limit of their own: swaps and signing in stay open', async () => {
    const edge = await startEdge({ RATE_LIMIT_PER_MINUTE: String(LIMIT), TRUST_PROXY: '1' })
    try {
      const ip = '198.51.100.9'
      // The devnet RPC is not faked here: what matters is whether the limit let the call through.
      assert.notEqual((await rpcRead(edge, ip, 'devnet')).status, 429)
      // A batch of N costs N: its request took one, the rest do not fit, and none of them is taken.
      assert.equal((await rpcRead(edge, ip, 'devnet', LIMIT)).status, 429, 'a batch of N costs N, all or none')
      assert.notEqual((await rpcRead(edge, ip, 'devnet')).status, 429, 'the last one of the minute')
      const price = await priceRead(edge, ip)
      assert.deepEqual([price.status, price.body.error], [429, 'rate_limited'], 'market reads share the read limit')
      assert.equal((await marketRead(edge, ip)).status, 200, 'the general limit is untouched')
      const device = await call(edge, '/seeker/challenge', ip)
      assert.deepEqual([device.status, device.body.error], [400, 'invalid_for'], 'the device challenge answers itself')
      const check = await call(edge, '/names/check', ip)
      assert.deepEqual(
        [check.status, check.body.error],
        [400, 'invalid_handle'],
        'the name check of a new account answers itself',
      )
      // And the other way: a burst of swaps leaves the reads alone.
      const other = '198.51.100.30'
      for (let i = 0; i < LIMIT; i += 1) assert.equal((await marketRead(edge, other)).status, 200)
      assert.equal((await marketRead(edge, other)).status, 429)
      assert.notEqual((await priceRead(edge, other)).status, 429, 'its reads are untouched')
    } finally {
      edge.server.close()
    }
  })

  it('names only routes Edge answers, with reservations off as with them on', () => {
    for (const RESERVATIONS of ['off', 'on']) {
      const names = new Set(createEdgeApp(loadConfig({ RESERVATIONS }), { log: () => undefined }).routeNames)
      for (const path of SIGN_IN_PATHS) assert.ok(names.has(path), `${path} with reservations ${RESERVATIONS}`)
    }
  })

  it('reads every market, RPC and private-ring path in the read limit, and nothing else', () => {
    for (const path of [
      '/market/price',
      '/market/token/solana/x/pools',
      '/rpc/mainnet',
      '/spr/devnet/rpc',
      '/spr/keys/proving-keys/a/b',
    ]) {
      assert.ok(READ_ROUTE.test(path), path)
    }
    for (const path of [
      '/swap/equities',
      '/swap/order',
      '/marketing',
      '/rpc',
      '/ai/explain',
      '/health',
      ...SIGN_IN_PATHS,
    ]) {
      assert.ok(!READ_ROUTE.test(path), path)
    }
  })

  it('lets one network reach Solana mainnet at most the limit a minute, whichever route it takes', async () => {
    const chain = fakeMainnet()
    let clock = Date.parse('2026-12-14T10:00:00.000Z')
    // The .skr hold lasts while SKR_HOLD_UNTIL is not set: a new name is looked up on mainnet.
    const config = loadConfig({ RATE_LIMIT_PER_MINUTE: String(LIMIT), TRUST_PROXY: '1', RPC_MAINNET_URL: MAINNET })
    const app = createEdgeApp(config, { fetchImpl: chain.fetchImpl, log: () => undefined, now: () => clock })
    const server = createServer((req, res) => void app.handle(req, res))
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
    const check = async (handle: string, ip: string) => {
      const response = await fetch(`${base}/names/check`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-real-ip': ip },
        body: JSON.stringify({ handle }),
      })
      return { status: response.status, body: (await response.json()) as Record<string, unknown> }
    }
    const rpcBatch = async (ip: string, calls: number) => {
      const response = await fetch(`${base}/rpc/mainnet`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-real-ip': ip },
        body: JSON.stringify(
          Array.from({ length: calls }, (_, id) => ({
            jsonrpc: '2.0',
            id,
            method: 'getAccountInfo',
            params: [MAINNET_ACCOUNT],
          })),
        ),
      })
      await response.arrayBuffer()
      return response.status
    }
    try {
      const ip = '198.51.100.41'
      assert.notEqual(await rpcBatch(ip, 2), 429, 'two mainnet calls of three')
      const first = await check('olena_first', ip)
      assert.deepEqual([first.status, first.body.available], [200, true], 'the third read')
      const lookups = chain.calls()
      const over = await check('olena_second', ip)
      assert.deepEqual([over.status, over.body.error], [429, 'rate_limited'], 'a fourth new name waits')
      assert.equal(chain.calls(), lookups, 'and reads nothing')
      assert.equal((await challengeAt(base, ip)).status, 200, 'while the sign-in limit itself still has room')

      clock += 60_000
      assert.notEqual(await rpcBatch(ip, LIMIT), 429, 'a new minute: all three on RPC')
      assert.deepEqual((await check('olena_first', ip)).body.available, true, 'a kept answer takes nothing')
      assert.equal((await check('olena_third', ip)).status, 429)
      // Over the limit is that network's 429, never a failed lookup that would hold the name back for everyone.
      const elsewhere = await check('olena_third', '203.0.113.41')
      assert.deepEqual([elsewhere.status, elsewhere.body.available], [200, true], 'another network has its own')
    } finally {
      server.close()
    }
  })

  it('counts every sign-in and account route in that limit, never in the general one', async () => {
    assert.deepEqual([...SIGN_IN_PATHS].sort(), Object.keys(OWN_ANSWER).sort(), 'each route has its own answer here')
    const edge = await startEdge({ RATE_LIMIT_PER_MINUTE: String(LIMIT), TRUST_PROXY: '1', ...FEEDBACK_ENV })
    try {
      let host = 10
      for (const path of SIGN_IN_PATHS) {
        const ip = `198.51.100.${host}`
        host += 1
        for (let i = 0; i < LIMIT; i += 1) assert.equal((await marketRead(edge, ip)).status, 200)
        assert.equal((await marketRead(edge, ip)).status, 429, `${path}: the general limit is used up`)
        const own = OWN_ANSWER[path]
        for (let i = 0; i < LIMIT; i += 1) {
          const answer = await call(edge, path, ip)
          assert.equal(answer.status, own?.status, `${path} answers itself`)
          assert.equal(answer.body?.error, own?.error, path)
        }
        const after = await challenge(edge, ip)
        assert.deepEqual([after.status, after.body.error], [429, 'rate_limited'], `${path} took from the sign-in limit`)
      }
    } finally {
      edge.server.close()
    }
  })
})

/** Any account address: the fake chain answers it has no account there. */
const MAINNET_ACCOUNT = 'So11111111111111111111111111111111111111112'

const challengeAt = (base: string, ip: string) =>
  fetch(`${base}/auth/challenge`, { method: 'POST', headers: { 'x-real-ip': ip } }).then(async (response) => {
    await response.arrayBuffer()
    return response
  })

/** The retry-after of a limited sign-in from `ip`, in seconds. */
async function retryAfter(edge: Edge, ip: string): Promise<string> {
  const response = await fetch(`${edge.base}/auth/challenge`, { method: 'POST', headers: { 'x-real-ip': ip } })
  await response.arrayBuffer()
  assert.equal(response.status, 429)
  return response.headers.get('retry-after') ?? '0'
}
