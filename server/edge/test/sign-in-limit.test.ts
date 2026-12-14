import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { getJson, startEdge, type Edge } from './fake-providers.ts'

// Signing in counts per network in a limit of its own: market and RPC reads never starve it.

const LIMIT = 3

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
      assert.equal((await challenge(edge, ip)).status, 200)
      assert.equal(
        (await getJson(edge, '/names/check', { method: 'POST', headers: { 'x-real-ip': ip } })).status === 429,
        false,
        'the name check of a new account counts with sign-in',
      )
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
