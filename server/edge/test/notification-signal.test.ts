import assert from 'node:assert/strict'
import { createHmac, randomBytes } from 'node:crypto'
import { test } from 'node:test'
import { relaySignal, verifySignal, type WakeStore } from '../src/notification-signal.ts'

const key = randomBytes(32)
const route = randomBytes(32).toString('hex')
const raw = Buffer.from('{ "topic": "test-chat", "sequence_id": 42 }')
const now = 1800000000000
const id = 'msg_synthetic'
const timestamp = String(now / 1000)
const sig = createHmac('sha256', key)
  .update(Buffer.concat([Buffer.from(id + '.' + timestamp + '.'), raw]))
  .digest('base64')
const headers = { id, timestamp, signature: 'v1,' + sig }

test('accepts exact signed bytes only and checks both ends of the time window', () => {
  assert.ok(verifySignal(key, headers, raw, now))
  assert.ok(verifySignal(key, { ...headers, signature: 'v0,ignored ' + headers.signature }, raw, now))
  assert.equal(verifySignal(key, headers, Buffer.from(JSON.stringify(JSON.parse(raw.toString()))), now), false)
  assert.equal(verifySignal(key, headers, raw, now + 301_000), false)
  assert.equal(verifySignal(key, headers, raw, now - 301_000), false)
  assert.equal(verifySignal(key, { ...headers, id: id + 'x' }, raw, now), false)
  assert.equal(verifySignal(randomBytes(32), headers, raw, now), false)
  assert.equal(verifySignal(key, { ...headers, signature: 'v1,broken' }, raw, now), false)
})

test('concurrent delivery wakes once with no conversation information or message', async () => {
  const claims = new Set<string>()
  const deliveries: unknown[] = []
  const store: WakeStore = {
    verificationKey: async () => key,
    claim: async (_, checkedKey, digest, until) => {
      assert.equal(checkedKey, key)
      assert.equal(until.getTime(), now + 301_000)
      assert.match(digest, /^[a-f0-9]{64}$/)
      if (claims.has(digest)) return null
      claims.add(digest)
      return 'installation'
    },
    release: async () => assert.fail('No failure'),
    forget: async () => assert.fail('No failure'),
  }
  const deliver = () =>
    relaySignal(store, route, headers, raw, now, async (payload) => {
      deliveries.push(payload)
    })
  assert.deepEqual((await Promise.all([deliver(), deliver()])).sort(), ['ignored', 'sent'])
  assert.deepEqual(deliveries, [
    { message: { token: 'installation', data: {}, android: { priority: 'HIGH', collapse_key: 'inbox', ttl: '60s' } } },
  ])
})

test('missing, rotated or revoked registration and an invalid signature never wake a device', async () => {
  const send = async () => {
    assert.fail('No push expected')
  }
  const none = { release: async () => assert.fail('No release'), forget: async () => assert.fail('No forget') }
  const store: WakeStore = { ...none, verificationKey: async () => key, claim: async () => null }
  assert.equal(await relaySignal(store, route, headers, raw, now, send), 'ignored')
  const absent: WakeStore = { ...none, verificationKey: async () => null, claim: async () => assert.fail('No claim') }
  assert.equal(await relaySignal(absent, route, headers, raw, now, send), 'ignored')
  assert.equal(
    await relaySignal(
      { ...absent, verificationKey: async () => key },
      route,
      headers,
      Buffer.from('different'),
      now,
      send,
    ),
    'ignored',
  )
})

test('a signal Google did not take can wake on the next try; an installation Google no longer knows is forgotten', async () => {
  const claims = new Set<string>()
  const forgotten: string[] = []
  const store: WakeStore = {
    verificationKey: async () => key,
    claim: async (_, __, digest) => {
      if (claims.has(digest)) return null
      claims.add(digest)
      return 'installation'
    },
    release: async (digest) => void claims.delete(digest),
    forget: async (gone, installation) => void forgotten.push(`${gone === route} ${installation}`),
  }
  const failing = async () => {
    throw new Error('Wake delivery failed')
  }
  await assert.rejects(relaySignal(store, route, headers, raw, now, failing), /Wake delivery failed/)
  assert.equal(claims.size, 0)
  assert.equal(await relaySignal(store, route, headers, raw, now, async () => 'sent'), 'sent')
  assert.equal(await relaySignal(store, route, headers, raw, now, async () => 'sent'), 'ignored')
  claims.clear()
  assert.equal(await relaySignal(store, route, headers, raw, now, async () => 'gone'), 'gone')
  assert.deepEqual(forgotten, ['true installation'])
})
