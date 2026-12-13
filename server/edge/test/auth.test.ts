import assert from 'node:assert/strict'
import { generateKeyPairSync, sign, type KeyObject } from 'node:crypto'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { after, before, describe, it } from 'node:test'

import { createLocalJWKSet, jwtVerify } from 'jose'

import { createEdgeApp } from '../src/app.ts'
import { checkChallenge, createChallenge, keySubject, SIGNED_MESSAGE } from '../src/auth.ts'
import { loadConfig } from '../src/config.ts'
import { HttpError } from '../src/http.ts'
import { MemoryNameStore } from '../src/names.ts'
import { fakeMainnet, MAINNET } from './fake-mainnet.ts'

interface Device {
  hex: string
  privateKey: KeyObject
}

function newDevice(): Device {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519')
  const der = publicKey.export({ format: 'der', type: 'spki' })
  return { hex: der.subarray(-32).toString('hex'), privateKey }
}

const signHex = (device: Device, message: string) =>
  sign(null, Buffer.from(message, 'utf8'), device.privateKey).toString('hex')

async function startEdge(env: NodeJS.ProcessEnv = {}) {
  let clock = Date.parse('2026-12-06T10:00:00Z')
  // A made-up mainnet: the `.skr` hold check never leaves this machine, so the tests run offline.
  const chain = fakeMainnet()
  const config = loadConfig({ RATE_LIMIT_PER_MINUTE: '1000', RPC_MAINNET_URL: MAINNET, ...env })
  const names = new MemoryNameStore()
  const app = createEdgeApp(config, { fetchImpl: chain.fetchImpl, log: () => undefined, names, now: () => clock })
  const server: Server = createServer((req, res) => void app.handle(req, res))
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  return {
    app,
    base,
    names,
    server,
    advance: (ms: number) => {
      clock += ms
    },
  }
}

const post = (url: string, body: unknown) =>
  fetch(url, { body: JSON.stringify(body), headers: { 'content-type': 'application/json' }, method: 'POST' })

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const json = async (response: Response): Promise<any> => response.json()

/** "Is this name free?", asked as the app and the site ask it: the name in a JSON body, never in the path. */
const nameCheck = (base: string, handle: string) =>
  fetch(`${base}/names/check`, {
    body: JSON.stringify({ handle }),
    headers: { 'content-type': 'application/json' },
    method: 'POST',
  })

async function challenge(base: string): Promise<string> {
  const response = await post(`${base}/auth/challenge`, {})
  assert.equal(response.status, 200)
  return (await json(response)).nonce
}

async function claim(base: string, device: Device, handle: string) {
  const nonce = await challenge(base)
  return post(`${base}/names`, {
    handle,
    nonce,
    publicKey: device.hex,
    signature: signHex(device, SIGNED_MESSAGE.nameClaim(handle, nonce)),
  })
}

async function messagingToken(base: string, device: Device) {
  const nonce = await challenge(base)
  return post(`${base}/auth/messaging-token`, {
    nonce,
    publicKey: device.hex,
    signature: signHex(device, SIGNED_MESSAGE.messagingToken(nonce)),
  })
}

describe('Lunko Edge · sign-in challenges', () => {
  const secret = Buffer.alloc(32, 7)
  const now = Date.parse('2026-12-06T10:00:00Z')

  it('accepts its own challenge until it expires', () => {
    const { nonce, expiresAt } = createChallenge(secret, now)
    assert.equal(checkChallenge(nonce, secret, now + 119_000), nonce)
    assert.equal(Date.parse(expiresAt), now + 120_000)
    assert.throws(() => checkChallenge(nonce, secret, now + 121_000), /expired/)
  })

  it('refuses a challenge signed with another secret or edited', () => {
    const { nonce } = createChallenge(secret, now)
    assert.throws(() => checkChallenge(nonce, Buffer.alloc(32, 8), now), /not issued/)
    const [expires, random, mac] = nonce.split('.')
    const later = `${Number(expires) + 3600}.${random}.${mac}`
    assert.throws(() => checkChallenge(later, secret, now), /not issued/)
    assert.throws(() => checkChallenge('a.b', secret, now), /nonce/)
    assert.throws(() => checkChallenge(42, secret, now), /nonce/)
  })

  it('accepts only the exact text it issued, so a spent challenge cannot come back spelled otherwise', () => {
    const { nonce } = createChallenge(secret, now)
    const [expires, random, mac = ''] = nonce.split('.')
    const status = (expected: number) => (error: unknown) => error instanceof HttpError && error.status === expected
    // Stray characters a lenient decoder skips: refused as malformed, never a 500 further on.
    for (const edited of [`${nonce}=`, `${expires}.${random}.${mac.slice(0, 20)}!${mac.slice(20)}`, ` ${nonce}`]) {
      assert.throws(() => checkChallenge(edited, secret, now), status(400), edited)
    }
    // The last character of a 32-byte MAC carries two unused bits: another spelling of the same bytes.
    const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_'
    const twin = `${mac.slice(0, -1)}${ALPHABET[ALPHABET.indexOf(mac.at(-1) ?? 'A') ^ 1]}`
    assert.deepEqual(Buffer.from(twin, 'base64url'), Buffer.from(mac, 'base64url'))
    assert.throws(() => checkChallenge(`${expires}.${random}.${twin}`, secret, now), status(401))
  })

  it('derives a subject that is neither the key nor a name', () => {
    const device = newDevice()
    const subject = keySubject(Buffer.from(device.hex, 'hex'))
    assert.match(subject, /^k1_[A-Za-z0-9_-]{32}$/)
    assert.ok(!subject.includes(device.hex.slice(0, 16)))
  })
})

describe('Lunko Edge · @names and messaging tokens', () => {
  let edge: Awaited<ReturnType<typeof startEdge>>
  const mia = newDevice()

  before(async () => {
    edge = await startEdge({ SERVICE_KEYS: mia.hex })
  })
  after(() => edge.server.close())

  it('says whether a name is free, reserved or invalid', async () => {
    assert.deepEqual(await json(await nameCheck(edge.base, 'oksana_k')), { handle: 'oksana_k', available: true })
    const reserved = await json(await nameCheck(edge.base, 'lunko_fan'))
    assert.equal(reserved.available, false)
    assert.equal(reserved.reason, 'reserved')
    assert.equal((await nameCheck(edge.base, 'abc')).status, 400)
    assert.equal((await nameCheck(edge.base, 'оля')).status, 400)
  })

  it('answers from a JSON body only, so the name stays out of request logs', async () => {
    // There is no path form: a name in the path would sit in the hosting provider's request log.
    for (const path of ['/names/oksana_k', '/names/lunko_fan', '/names/oksana_k/wallet', '/names/oksana_k/seeker']) {
      const byPath = await fetch(`${edge.base}${path}`)
      assert.equal(byPath.status, 404, path)
      assert.equal((await json(byPath)).error, 'not_found', path)
    }
    // The name as a person types it.
    assert.deepEqual(await json(await post(`${edge.base}/names/check`, { handle: '@Oksana_K' })), {
      handle: 'oksana_k',
      available: true,
    })
    for (const body of [{}, { handle: 42 }, null, 'oksana_k']) {
      assert.equal((await post(`${edge.base}/names/check`, body)).status, 400, JSON.stringify(body))
    }
    const notJson = await fetch(`${edge.base}/names/check`, { body: 'handle=oksana_k', method: 'POST' })
    assert.equal(notJson.status, 415)
  })

  it('claims a name once, first come first served', async () => {
    const oksana = newDevice()
    const response = await claim(edge.base, oksana, 'oksana_k')
    assert.equal(response.status, 201)
    assert.deepEqual(await json(response), { handle: 'oksana_k', status: 'claimed' })
    assert.equal((await claim(edge.base, oksana, 'oksana_k')).status, 200)
    assert.equal((await claim(edge.base, newDevice(), 'oksana_k')).status, 409)
    const second = await claim(edge.base, oksana, 'oksana_two')
    assert.equal(second.status, 409)
    assert.equal((await json(second)).handle, 'oksana_k')
    assert.deepEqual(await json(await nameCheck(edge.base, 'oksana_k')), {
      handle: 'oksana_k',
      available: false,
      reason: 'taken',
    })
  })

  it('spends the challenge of a claim and of a token: the same signed request works once', async () => {
    const device = newDevice()
    const nonce = await challenge(edge.base)
    const claimBody = {
      handle: 'once_only',
      nonce,
      publicKey: device.hex,
      signature: signHex(device, SIGNED_MESSAGE.nameClaim('once_only', nonce)),
    }
    assert.equal((await post(`${edge.base}/names`, claimBody)).status, 201)
    const claimAgain = await post(`${edge.base}/names`, claimBody)
    assert.equal(claimAgain.status, 409)
    assert.equal((await json(claimAgain)).error, 'nonce_used')
    const tokenNonce = await challenge(edge.base)
    const tokenBody = {
      nonce: tokenNonce,
      publicKey: device.hex,
      signature: signHex(device, SIGNED_MESSAGE.messagingToken(tokenNonce)),
    }
    assert.equal((await post(`${edge.base}/auth/messaging-token`, tokenBody)).status, 200)
    const tokenAgain = await post(`${edge.base}/auth/messaging-token`, tokenBody)
    assert.equal(tokenAgain.status, 409)
    assert.equal((await json(tokenAgain)).error, 'nonce_used')
  })

  it('normalises a name before it is stored', async () => {
    const response = await claim(edge.base, newDevice(), 'Taras_99')
    // The signature covers the name as sent; Edge refuses it once normalised differently.
    assert.equal(response.status, 401)
    const ok = await claim(edge.base, newDevice(), 'taras_99')
    assert.equal(ok.status, 201)
  })

  it('refuses reserved names, wrong signatures and a signature made for another action', async () => {
    assert.equal((await claim(edge.base, newDevice(), 'support')).status, 409)

    const device = newDevice()
    const nonce = await challenge(edge.base)
    const forToken = signHex(device, SIGNED_MESSAGE.messagingToken(nonce))
    const reused = await post(`${edge.base}/names`, {
      handle: 'reuse_me',
      nonce,
      publicKey: device.hex,
      signature: forToken,
    })
    assert.equal(reused.status, 401)

    const other = newDevice()
    const stolen = await post(`${edge.base}/names`, {
      handle: 'reuse_me',
      nonce,
      publicKey: device.hex,
      signature: signHex(other, SIGNED_MESSAGE.nameClaim('reuse_me', nonce)),
    })
    assert.equal(stolen.status, 401)
    assert.equal(await edge.names.isTaken('reuse_me'), false)
  })

  it('refuses an expired challenge', async () => {
    const device = newDevice()
    const nonce = await challenge(edge.base)
    edge.advance(121_000)
    const response = await post(`${edge.base}/names`, {
      handle: 'late_comer',
      nonce,
      publicKey: device.hex,
      signature: signHex(device, SIGNED_MESSAGE.nameClaim('late_comer', nonce)),
    })
    assert.equal(response.status, 401)
    assert.equal((await json(response)).error, 'expired_nonce')
  })

  it('issues messaging tokens only to a key with a name or to our own services', async () => {
    const stranger = newDevice()
    const refused = await messagingToken(edge.base, stranger)
    assert.equal(refused.status, 403)
    assert.equal((await json(refused)).error, 'no_name')

    assert.equal((await claim(edge.base, stranger, 'new_friend')).status, 201)
    const issued = await messagingToken(edge.base, stranger)
    assert.equal(issued.status, 200)
    const { token } = await json(issued)
    const jwks = createLocalJWKSet(await json(await fetch(`${edge.base}/.well-known/jwks.json`)))
    const { payload } = await jwtVerify(token, jwks, {
      audience: 'xmtp',
      currentDate: new Date('2026-12-06T10:03:00Z'),
      issuer: 'lunko-edge',
    })
    assert.equal(payload.sub, keySubject(Buffer.from(stranger.hex, 'hex')))
    assert.equal(payload.scope, 'xmtp:access')

    assert.equal((await messagingToken(edge.base, mia)).status, 200)
  })
})

describe('Lunko Edge · client address behind a proxy', () => {
  it('limits by the proxy header only when told to trust it', async () => {
    for (const trust of [false, true]) {
      const config = loadConfig({ RATE_LIMIT_PER_MINUTE: '2', TRUST_PROXY: trust ? '1' : '0' })
      const app = createEdgeApp(config, { log: () => undefined, names: new MemoryNameStore() })
      const server = createServer((req, res) => void app.handle(req, res))
      await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
      const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
      const statuses: number[] = []
      for (const ip of ['198.51.100.1', '198.51.100.2', '198.51.100.3']) {
        statuses.push((await fetch(`${base}/health`, { headers: { 'x-real-ip': ip } })).status)
      }
      server.close()
      // Trusted: three clients, one request each. Untrusted: one socket, the third is limited.
      assert.deepEqual(statuses, trust ? [200, 200, 200] : [200, 200, 429])
    }
  })
})

describe('Lunko Edge · production configuration', () => {
  const base = { EDGE_JWT_PRIVATE_KEY: 'x', NODE_ENV: 'production', RPC_MAINNET_URL: 'https://rpc.example/' }

  it('requires the challenge secret and the name registry', () => {
    assert.throws(() => loadConfig({ ...base, NAMES_DATABASE_URL: 'postgres://h/db' }), /AUTH_CHALLENGE_SECRET/)
    assert.throws(
      () => loadConfig({ ...base, AUTH_CHALLENGE_SECRET: Buffer.alloc(32).toString('base64url') }),
      /NAMES_DATABASE_URL/,
    )
    assert.throws(() => loadConfig({ AUTH_CHALLENGE_SECRET: 'short' }), /32 bytes/)
    assert.throws(() => loadConfig({ SERVICE_KEYS: 'not-a-key' }), /SERVICE_KEYS/)
  })

  it('requires a mainnet RPC of its own, and keeps the public one for development', () => {
    const ready = {
      ...base,
      AUTH_CHALLENGE_SECRET: Buffer.alloc(32).toString('base64url'),
      NAMES_DATABASE_URL: 'postgres://h/db',
    }
    assert.equal(loadConfig(ready).rpc.mainnet, 'https://rpc.example/')
    for (const missing of [undefined, '', '  ']) {
      assert.throws(
        () => loadConfig({ ...ready, RPC_MAINNET_URL: missing }),
        /RPC_MAINNET_URL is required in production/,
      )
    }
    assert.throws(() => loadConfig({ ...ready, RPC_MAINNET_URL: 'not a url' }), /RPC_MAINNET_URL must be a URL/)
    assert.throws(
      () => loadConfig({ ...ready, RPC_MAINNET_URL: 'http://rpc.example/' }),
      /RPC_MAINNET_URL must use https/,
    )
    assert.equal(loadConfig({}).rpc.mainnet, 'https://api.mainnet-beta.solana.com')
  })

  it('reads a number it can use or refuses to start: never NaN', () => {
    const unset = loadConfig({ RATE_LIMIT_PER_MINUTE: '', XMTP_JWT_TTL_SECONDS: ' ' })
    assert.equal(unset.rateLimitPerMinute, 120)
    assert.equal(unset.xmtpTokens.ttlSeconds, 600)
    const set = loadConfig({ RATE_LIMIT_PER_MINUTE: '300', XMTP_JWT_TTL_SECONDS: '900' })
    assert.equal(set.rateLimitPerMinute, 300)
    assert.equal(set.xmtpTokens.ttlSeconds, 900)
    assert.equal(loadConfig({}).port, 8787)
    assert.equal(loadConfig({ PORT: ' 8080 ' }).port, 8080)
    for (const name of ['RATE_LIMIT_PER_MINUTE', 'XMTP_JWT_TTL_SECONDS', 'PORT']) {
      for (const value of ['abc', '12abc', 'NaN', '0', '-5', '1.5', '1e9', '0x10', '1e3', '+5', '1_000', '8 080']) {
        assert.throws(() => loadConfig({ [name]: value }), new RegExp(`${name} must be an integer`), `${name}=${value}`)
      }
    }
    assert.throws(() => loadConfig({ PORT: '65536' }), /PORT must be an integer 1–65535$/)
  })

  it('reads the end of the .skr hold only as an ISO time with its zone, and never repeats the value', () => {
    assert.equal(loadConfig({}).reservations.skrHoldUntil, null)
    assert.equal(loadConfig({ SKR_HOLD_UNTIL: ' ' }).reservations.skrHoldUntil, null)
    const end = Date.parse('2027-01-31T00:00:00Z')
    for (const value of [
      '2027-01-31T00:00:00Z',
      '2027-01-31T00:00Z',
      '2027-01-31T02:00:00+02:00',
      '2027-01-30T19:00:00.000-05:00',
    ]) {
      assert.equal(loadConfig({ SKR_HOLD_UNTIL: value }).reservations.skrHoldUntil, end, value)
    }
    const refusal = 'SKR_HOLD_UNTIL must be an ISO time with its zone, such as 2027-01-31T00:00:00Z'
    for (const value of [
      '12',
      '2027',
      '2027-01-31',
      '2027-01-31T00:00:00',
      '2027-02-30T00:00:00Z',
      '2027-01-31T24:00:00Z',
      '2027-01-31T00:60:00Z',
      '2027-01-31T00:00:60Z',
      '2027-01-31T00:00:00+25:00',
      '0012-01-31T00:00:00Z',
      '31.01.2027',
      'tomorrow',
    ]) {
      assert.throws(
        () => loadConfig({ SKR_HOLD_UNTIL: value }),
        (error: Error) => error.message === refusal,
        value,
      )
    }
  })
})
