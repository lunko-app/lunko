import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { SIGN_IN_PATHS } from '../src/app.ts'
import { getJson, startEdge, type Edge } from './fake-providers.ts'

// Signing in and the account count per network in a limit of their own: market and RPC reads never starve them.

const LIMIT = 3
const FEEDBACK_ENV = { TELEGRAM_FEEDBACK_BOT_TOKEN: `7000000002:${'B'.repeat(35)}`, TELEGRAM_FEEDBACK_CHAT_ID: '-1001234567890' }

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
const marketRead = (edge: Edge, ip: string) => getJson(edge, '/swap/equities', { headers: { 'x-real-ip': ip } })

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

  it('moves the device challenge out of the general limit, after a burst of RPC reads', async () => {
    const edge = await startEdge({ RATE_LIMIT_PER_MINUTE: String(LIMIT), TRUST_PROXY: '1' })
    try {
      const ip = '198.51.100.9'
      for (let i = 0; i < LIMIT; i += 1) {
        await getJson(edge, '/rpc/mainnet', {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-real-ip': ip },
          body: JSON.stringify({ jsonrpc: '2.0', id: i, method: 'getBalance', params: [] }),
        })
      }
      assert.equal((await marketRead(edge, ip)).status, 429, 'the general limit is used up')
      const device = await call(edge, '/seeker/challenge', ip)
      assert.deepEqual([device.status, device.body.error], [400, 'invalid_for'], 'the device challenge answers itself')
      const check = await call(edge, '/names/check', ip)
      assert.deepEqual([check.status, check.body.error], [400, 'invalid_handle'], 'the name check of a new account answers itself')
    } finally {
      edge.server.close()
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

/** The retry-after of a limited sign-in from `ip`, in seconds. */
async function retryAfter(edge: Edge, ip: string): Promise<string> {
  const response = await fetch(`${edge.base}/auth/challenge`, { method: 'POST', headers: { 'x-real-ip': ip } })
  await response.arrayBuffer()
  assert.equal(response.status, 429)
  return response.headers.get('retry-after') ?? '0'
}
