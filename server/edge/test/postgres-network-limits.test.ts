// Daily network counts against a real database: two Edge instances share one registry, so new @names
// and wallet checks from one network stop at the same limit whichever instance they reach. Runs only
// when EDGE_TEST_DATABASE_URL points at a local database (127.0.0.1, localhost or ::1) with the Edge
// migrations applied, as the `lunko_edge` role; never against a live one.

import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { after, before, describe, it } from 'node:test'

import { createEdgeApp } from '../src/app.ts'
import { SIGNED_MESSAGE } from '../src/auth.ts'
import { loadConfig } from '../src/config.ts'
import { NETWORK_LIMITS } from '../src/network-limits.ts'
import { createPostgresWalletStore } from '../src/wallets.ts'
import { newKeys, signWith, type Keys } from './fake-mainnet.ts'

const url = process.env.EDGE_TEST_DATABASE_URL ?? ''

function isLocal(value: string): boolean {
  try {
    return ['127.0.0.1', 'localhost', '[::1]'].includes(new URL(value).hostname)
  } catch {
    return false
  }
}

const skip = !url
  ? 'set EDGE_TEST_DATABASE_URL to a local database with the migrations applied'
  : !isLocal(url)
    ? 'EDGE_TEST_DATABASE_URL must point at a local database'
    : false
// `npm run test:db` runs these before every deploy: there they fail rather than skip.
if (skip && process.env.EDGE_TEST_REQUIRE_DATABASE === '1') throw new Error(`the database suite cannot run: ${skip}`)

/** A fresh name for each case, so that runs never collide. */
const handle = () => `q${randomBytes(5).toString('hex')}`

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const json = async (response: Response): Promise<any> => response.json()

describe('Postgres · daily network counts on every instance', { skip }, () => {
  const closers: Array<() => Promise<void>> = []
  const servers: Server[] = []
  const bases: string[] = []

  before(async () => {
    // One secret for both, as in production: their challenges and their counter keys are the same.
    // A fresh one each run, so that the counts of an earlier run match nothing.
    const secret = randomBytes(32).toString('base64url')
    for (let instance = 0; instance < 2; instance += 1) {
      // Every store in the one database, as Edge runs; the wallets' store is passed in to be closed.
      const wallets = createPostgresWalletStore(url)
      const config = loadConfig({
        AUTH_CHALLENGE_SECRET: secret,
        NAMES_DATABASE_URL: url,
        NAME_CLAIMS_PER_DAY: '2',
        RATE_LIMIT_PER_MINUTE: '100000',
        // The .skr hold is over, so claiming a name reads nothing on mainnet.
        SKR_HOLD_UNTIL: '2026-01-01T00:00:00Z',
        TRUST_PROXY: '1',
      })
      const app = createEdgeApp(config, {
        fetchImpl: async () => {
          throw new Error('these routes call no provider')
        },
        log: () => undefined,
        wallets,
      })
      const stores = [wallets, app.names, app.reservations, app.inboxes, app.accounts, app.reports, app.feedback]
      for (const store of stores as Array<{ close?: () => Promise<void> }>) closers.push(async () => store.close?.())
      const server = createServer((req, res) => void app.handle(req, res))
      await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
      servers.push(server)
      bases.push(`http://127.0.0.1:${(server.address() as AddressInfo).port}`)
    }
  })

  after(async () => {
    for (const server of servers) server.close()
    await Promise.all(closers.map((close) => close()))
  })

  const send = (instance: number, path: string, body: unknown, ip: string) =>
    fetch(`${bases[instance]}${path}`, {
      body: JSON.stringify(body),
      headers: { 'content-type': 'application/json', 'x-real-ip': ip },
      method: 'POST',
    })

  async function claimOn(instance: number, ip: string, device: Keys, name: string) {
    const { nonce } = await json(await send(instance, '/auth/challenge', {}, ip))
    const signature = signWith(device, SIGNED_MESSAGE.nameClaim(name, nonce)).toString('hex')
    return send(instance, '/names', { handle: name, nonce, publicKey: device.hex, signature }, ip)
  }

  it('stops new @names from one network at the same limit on both instances', async () => {
    const ip = '198.51.100.90'
    const taken = handle()
    assert.equal((await claimOn(0, ip, newKeys(), taken)).status, 201)
    // A name already taken gives its count back, on the other instance too.
    assert.equal((await claimOn(1, ip, newKeys(), taken)).status, 409)
    assert.equal((await claimOn(1, ip, newKeys(), handle())).status, 201)
    for (const instance of [0, 1]) {
      const refused = await claimOn(instance, ip, newKeys(), handle())
      assert.equal(refused.status, 429, `instance ${instance}`)
      assert.equal((await json(refused)).error, 'limit_reached')
    }
    assert.equal((await claimOn(1, '198.51.100.91', newKeys(), handle())).status, 201, 'another address')
  })

  it('stops wallet checks from one network at the same limit on both instances', async () => {
    const ip = '198.51.100.92'
    const body = { handle: handle(), address: newKeys().address }
    const { address } = NETWORK_LIMITS.wallet_check
    for (let n = 0; n < address; n += 1) {
      assert.equal((await send(n % 2, '/names/wallet', body, ip)).status, 200, `check ${n}`)
    }
    for (const instance of [0, 1]) {
      const refused = await send(instance, '/names/wallet', body, ip)
      assert.equal(refused.status, 429, `instance ${instance}`)
      assert.equal((await json(refused)).error, 'rate_limited')
    }
  })
})
