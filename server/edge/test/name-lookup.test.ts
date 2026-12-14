// Search by exact @name (`POST /names/findable`, `POST /names/find`; README «Search by @name»). The cases
// follow the tests the design names: every "not found" is one answer, a search finds only the exact name of
// a person who turned search on, a refusal never says whether the name exists, the handle never sits in a
// path, a query or a log, and the daily limits count the account and its networks all or none. The second
// suite runs the same against a real database when EDGE_TEST_DATABASE_URL points at a local one with the
// Edge migrations applied (sql/ and sql/pending/), as the `lunko_edge` role; never against a live one.

import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { after, before, describe, it } from 'node:test'

import { createEdgeApp, NAME_FINDS_PER_MINUTE, type EdgeDeps } from '../src/app.ts'
import { keySubject, SIGNED_MESSAGE } from '../src/auth.ts'
import { loadConfig } from '../src/config.ts'
import { createPostgresInboxStore, MemoryInboxStore } from '../src/inboxes.ts'
import { createPostgresFindableStore, FIND_STATEMENT_TIMEOUT, MemoryFindableStore } from '../src/name-lookup.ts'
import { MemoryNameStore } from '../src/names.ts'
import { counterHash } from '../src/network-limits.ts'
import { connect } from '../src/postgres.ts'
import {
  createPostgresReservationStore,
  dayOf,
  MemoryReservationStore,
  type ReservationStore,
} from '../src/reservations.ts'
import { MemoryWalletStore } from '../src/wallets.ts'
import { newIdentity, signAsIdentity } from './fake-identity.ts'
import { newKeys, signWith, type Keys } from './fake-mainnet.ts'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const json = async (response: Response): Promise<any> => response.json()

/** A fresh name of exactly ten characters, so that every answer about one has the same length. */
const handle = (prefix = 'f') => `${prefix}${randomBytes(8).toString('hex')}`.slice(0, 10)

const SECRET = randomBytes(32).toString('base64url')
const subjectOf = (keys: Keys) => keySubject(Buffer.from(keys.hex, 'hex'))

interface Edge {
  base: string
  lines: string[]
  clock: { now: number }
  close(): Promise<void>
}

async function startEdge(env: Record<string, string>, deps: Partial<EdgeDeps> = {}, clock = { now: 0 }) {
  const config = loadConfig({
    AUTH_CHALLENGE_SECRET: SECRET,
    NAME_CLAIMS_PER_DAY: '100000',
    RATE_LIMIT_PER_MINUTE: '1000000',
    // The .skr hold is over, so claiming a name reads nothing on mainnet.
    SKR_HOLD_UNTIL: '2026-01-01T00:00:00Z',
    TRUST_PROXY: '1',
    ...env,
  })
  const lines: string[] = []
  const app = createEdgeApp(config, {
    fetchImpl: async () => {
      throw new Error('these routes call no provider')
    },
    log: (line) => lines.push(line),
    ...(clock.now ? { now: () => clock.now } : {}),
    ...deps,
  })
  const server: Server = createServer((req, res) => void app.handle(req, res))
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  return {
    base,
    clock,
    lines,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  } satisfies Edge
}

/** The calls a phone makes, from one client address. */
function client(edge: Edge) {
  const post = (path: string, body: unknown, ip = '203.0.113.10') =>
    fetch(`${edge.base}${path}`, {
      body: typeof body === 'string' ? body : JSON.stringify(body),
      headers: { 'content-type': 'application/json', 'x-forwarded-for': ip },
      method: 'POST',
    })
  const challenge = async (): Promise<string> => (await json(await post('/auth/challenge', {}))).nonce as string

  /** A device key that holds `name`, with its inbox bound unless `inbox` is false. */
  async function account(name: string, inbox = true): Promise<Keys & { inboxId: string | null }> {
    const device = newKeys()
    const nonce = await challenge()
    const claimed = await post('/names', {
      handle: name,
      nonce,
      publicKey: device.hex,
      signature: signWith(device, SIGNED_MESSAGE.nameClaim(name, nonce)).toString('hex'),
    })
    assert.equal(claimed.status, 201, `claim ${name}`)
    if (!inbox) return { ...device, inboxId: null }
    const identity = newIdentity()
    const bindNonce = await challenge()
    const text = SIGNED_MESSAGE.inboxBind(name, identity.inboxId, bindNonce)
    const bound = await post('/inbox/bind', {
      identitySignature: signAsIdentity(identity, text),
      inboxId: identity.inboxId,
      nonce: bindNonce,
      publicKey: device.hex,
      signature: signWith(device, text).toString('hex'),
    })
    assert.equal(bound.status, 200, `bind ${name}`)
    return { ...device, inboxId: identity.inboxId }
  }

  async function findable(device: Keys, wanted?: boolean, extra: { nonce?: string; text?: string } = {}) {
    const nonce = extra.nonce ?? (await challenge())
    const state = wanted === undefined ? 'read' : wanted ? 'on' : 'off'
    return post('/names/findable', {
      ...(wanted === undefined ? {} : { findable: wanted }),
      nonce,
      publicKey: device.hex,
      signature: signWith(device, extra.text ?? SIGNED_MESSAGE.findable(state, nonce)).toString('hex'),
    })
  }

  async function turnOn(device: Keys): Promise<void> {
    const answer = await findable(device, true)
    assert.equal(answer.status, 200)
    assert.deepEqual(await json(answer), { findable: true })
  }

  interface FindExtra {
    nonce?: string
    text?: string
    signer?: Keys
    ip?: string
    path?: string
    fields?: Record<string, unknown>
    raw?: string
  }

  async function find(device: Keys, name: string, extra: FindExtra = {}) {
    const nonce = extra.nonce ?? (await challenge())
    const signed = name.trim().replace(/^@/, '').toLowerCase()
    const body = extra.raw ?? {
      handle: name,
      nonce,
      publicKey: device.hex,
      signature: signWith(extra.signer ?? device, extra.text ?? SIGNED_MESSAGE.nameFind(signed, nonce)).toString('hex'),
      ...extra.fields,
    }
    return post(extra.path ?? '/names/find', body, extra.ip)
  }

  async function inboxOf(device: Keys, name: string, ip?: string): Promise<string | null> {
    const answer = await find(device, name, ip ? { ip } : {})
    assert.equal(answer.status, 200, `find ${name}: ${answer.status}`)
    const body = await json(answer)
    assert.deepEqual(Object.keys(body).sort(), ['handle', 'inboxId'], 'the name and its inbox, nothing more')
    return body.inboxId as string | null
  }

  async function deleteAccount(device: Keys, name: string): Promise<void> {
    const nonce = await challenge()
    const answer = await post('/account/delete', {
      handle: name,
      nonce,
      publicKey: device.hex,
      signature: signWith(device, SIGNED_MESSAGE.accountDelete(name, nonce)).toString('hex'),
    })
    assert.equal(answer.status, 200)
  }

  return { account, challenge, deleteAccount, find, findable, inboxOf, post, turnOn }
}

/** Status, every header but `date`, and the body with the name asked about masked. */
async function shape(response: Response, name: string) {
  const headers = Object.fromEntries([...response.headers].filter(([key]) => key !== 'date'))
  const text = (await response.text()).split(name).join('#'.repeat(name.length))
  return { body: text, headers, status: response.status }
}

/** The seven ways a search finds nothing, each prepared on `edge`; the names are all ten characters. */
async function notFoundCases(phone: ReturnType<typeof client>, reserveForSite: (name: string) => Promise<void>) {
  const missing = handle()
  const off = handle()
  await phone.account(off)
  const deleted = `fl${randomBytes(4).toString('hex')}`
  const gone = await phone.account(deleted)
  await phone.turnOn(gone)
  await phone.deleteAccount(gone, deleted)
  // The held form of the deleted name: `1` folds to `l`.
  const heldLookAlike = `f1${deleted.slice(2)}`
  const reserved = 'adventurer'
  const site = handle('s')
  await reserveForSite(site)
  const noInbox = handle()
  await phone.turnOn(await phone.account(noInbox, false))
  return { deleted, heldLookAlike, missing, noInbox, off, reserved, site }
}

describe('Lunko Edge · search by exact @name (memory)', () => {
  let edge: Edge
  let phone: ReturnType<typeof client>
  const clock = { now: Date.parse('2026-12-15T09:00:00Z') }
  const names = new MemoryNameStore(() => clock.now)
  const inboxes = new MemoryInboxStore(() => clock.now)
  const wallets = new MemoryWalletStore(() => clock.now)
  const findableStore = new MemoryFindableStore({ inboxes, names, wallets }, () => clock.now)
  const reservations = new MemoryReservationStore(names, () => clock.now)
  let searcher: Keys

  before(async () => {
    edge = await startEdge(
      { NAME_FIND_NETWORK_ADDRESS: '100000', NAME_FIND_NETWORK_WIDE: '100000' },
      { findable: findableStore, inboxes, names, reservations, wallets },
      clock,
    )
    phone = client(edge)
    searcher = await phone.account(handle())
    // The searcher has had its @name for more than a day: 20 searches a day.
    clock.now += 25 * 3_600_000
  })
  after(() => edge.close())

  /** Moves the clock past the minute limit of every account. */
  const nextMinute = () => {
    clock.now += 61_000
  }

  it('the switch is off until the person turns it on, and reads back as it is', async () => {
    const name = handle()
    const person = await phone.account(name)
    assert.deepEqual(await json(await phone.findable(person)), { findable: false })
    assert.equal(await phone.inboxOf(searcher, name), null)
    await phone.turnOn(person)
    assert.deepEqual(await json(await phone.findable(person)), { findable: true })
    assert.equal(await phone.inboxOf(searcher, name), person.inboxId)
    // The signed text names the state: a signature over "read" never turns it on.
    const nonce = await phone.challenge()
    const mismatch = await phone.findable(person, false, { nonce, text: SIGNED_MESSAGE.findable('read', nonce) })
    assert.equal(mismatch.status, 401)
    // A challenge works once.
    const once = await phone.challenge()
    assert.equal((await phone.findable(person, undefined, { nonce: once })).status, 200)
    const again = await phone.findable(person, undefined, { nonce: once })
    assert.equal(again.status, 409)
    assert.equal((await json(again)).error, 'nonce_used')
    // Anything but true, false or nothing.
    const bad = await phone.post('/names/findable', {
      findable: 'yes',
      nonce: once,
      publicKey: person.hex,
      signature: '',
    })
    assert.equal((await json(bad)).error, 'bad_findable')
    // An account without a @name has nothing to turn on.
    assert.equal((await json(await phone.findable(newKeys(), true))).error, 'no_name')
    nextMinute()
  })

  it('1 · seven cases of "not found" give one answer: status, body and every header but date', async () => {
    const cases = await notFoundCases(phone, async (name) => {
      // A reservation on the site that has not moved to the app: its owner is a Name Key.
      assert.equal((await names.claim(name, `n1_${randomBytes(16).toString('hex')}`)).status, 'claimed')
    })
    const found = handle()
    const person = await phone.account(found)
    await phone.turnOn(person)
    nextMinute()
    const answers = []
    for (const name of Object.values(cases)) {
      const answer = await phone.find(searcher, name)
      answers.push(await shape(answer, name))
    }
    nextMinute()
    for (const answer of answers) assert.deepEqual(answer, answers[0])
    assert.equal(answers[0]?.status, 200)
    assert.match(answers[0]?.body ?? '', /^\{"handle":"#{10}","inboxId":null\}$/)
    // The one that is found differs only in its inbox.
    const yes = await phone.find(searcher, found)
    const body = await json(yes)
    assert.deepEqual(body, { handle: found, inboxId: person.inboxId })
    nextMinute()
  })

  it('3 and 4 · a find carries the name and the inbox only; turning search off hides it at once', async () => {
    const name = handle()
    const person = await phone.account(name)
    await phone.turnOn(person)
    assert.equal(await phone.inboxOf(searcher, name), person.inboxId)
    assert.equal((await json(await phone.findable(person, false))).findable, false)
    assert.equal(await phone.inboxOf(searcher, name), null)
    nextMinute()
  })

  it('5 · no signature, another key or a spent challenge: the same refusal for a real name and an invented one', async () => {
    const real = handle()
    await phone.turnOn(await phone.account(real))
    const invented = handle()
    const other = newKeys()
    const refusals = async (name: string) => {
      const unsigned = await phone.find(searcher, name, { fields: { signature: undefined } })
      const foreign = await phone.find(searcher, name, { signer: other })
      const nonce = await phone.challenge()
      await phone.find(searcher, name, { nonce })
      nextMinute()
      const spent = await phone.find(searcher, name, { nonce })
      return Promise.all([shape(unsigned, name), shape(foreign, name), shape(spent, name)])
    }
    const forReal = await refusals(real)
    const forInvented = await refusals(invented)
    assert.deepEqual(forReal, forInvented)
    assert.deepEqual(
      forReal.map((answer) => answer.status),
      [400, 401, 409],
    )
    nextMinute()
  })

  it('6 · a name in the path is no route, and a name in the query is refused; neither reaches a log line', async () => {
    const name = handle()
    await phone.turnOn(await phone.account(name))
    const before = edge.lines.length
    const inPath = await phone.find(searcher, name, { path: `/names/find/${name}` })
    assert.equal(inPath.status, 404)
    assert.equal((await json(inPath)).error, 'not_found')
    const inQuery = await phone.find(searcher, name, { path: `/names/find?handle=${name}` })
    assert.equal(inQuery.status, 400)
    assert.equal((await json(inQuery)).error, 'query_not_allowed')
    const written = edge.lines.slice(before)
    assert.ok(
      written.some((line) => line.startsWith('POST unmatched 404')),
      written.join('\n'),
    )
    assert.ok(
      written.some((line) => line.startsWith('POST /names/find 400')),
      written.join('\n'),
    )
    for (const line of edge.lines) assert.ok(!line.includes(name), `a log line names the person: ${line}`)
    nextMinute()
  })

  it('7 · the 21st search of an ordinary account is refused for any name', async () => {
    const asker = await phone.account(handle())
    // Older than a day: the ordinary limit, not a new account's.
    clock.now += 25 * 3_600_000
    const target = handle()
    await phone.turnOn(await phone.account(target))
    for (let count = 1; count <= 20; count += 1) {
      assert.equal((await phone.find(asker, count % 2 ? target : handle())).status, 200, `search ${count}`)
      if (count % NAME_FINDS_PER_MINUTE === 0) nextMinute()
    }
    for (const name of [target, handle()]) {
      const refused = await phone.find(asker, name)
      assert.equal(refused.status, 429)
      assert.equal((await json(refused)).error, 'rate_limited')
      assert.ok(Number(refused.headers.get('retry-after')) > 0)
    }
    nextMinute()
  })

  it('7 · past its minute an account waits, and the day does not count what the minute refused', async () => {
    const asker = await phone.account(handle())
    clock.now += 25 * 3_600_000
    for (let count = 1; count <= NAME_FINDS_PER_MINUTE; count += 1) {
      assert.equal((await phone.find(asker, handle())).status, 200)
    }
    const burst = await phone.find(asker, handle())
    assert.equal(burst.status, 429)
    assert.ok(Number(burst.headers.get('retry-after')) <= 60)
    const counted = await reservations.counted(
      counterHash(Buffer.from(SECRET, 'base64url'), 'name_find_account', subjectOf(asker), clock.now),
      dayOf(clock.now),
    )
    assert.equal(counted, NAME_FINDS_PER_MINUTE)
    nextMinute()
  })

  it('8 · a new account stops at its 6th search; a new one with the Seeker badge only at its 41st', async () => {
    const fresh = await phone.account(handle())
    for (let count = 1; count <= 5; count += 1) assert.equal((await phone.find(fresh, handle())).status, 200)
    nextMinute()
    assert.equal((await json(await phone.find(fresh, handle()))).error, 'rate_limited')

    const seeker = await phone.account(handle())
    await wallets.bind(subjectOf(seeker), '7EcDhSYGxXyscszYEp35KHN8vvw3svAuLKTzXwCFLtV')
    assert.equal(await wallets.showBadge(subjectOf(seeker), 'Sgt1111111111111111111111111111111111111111'), 'shown')
    for (let count = 1; count <= 40; count += 1) {
      assert.equal((await phone.find(seeker, handle())).status, 200, `search ${count}`)
      if (count % NAME_FINDS_PER_MINUTE === 0) nextMinute()
    }
    assert.equal((await json(await phone.find(seeker, handle()))).error, 'rate_limited')
    nextMinute()
  })

  it('9 · nothing fuzzy: a look-alike or a prefix finds nobody; @ and capitals are the same name', async () => {
    const name = `bob_${randomBytes(3).toString('hex')}`
    const person = await phone.account(name)
    await phone.turnOn(person)
    assert.equal(await phone.inboxOf(searcher, name.replace('o', '0')), null)
    assert.equal(await phone.inboxOf(searcher, name.slice(0, -1)), null)
    assert.equal(await phone.inboxOf(searcher, `@${name.toUpperCase()}`), person.inboxId)
    nextMinute()
  })

  it('10 · an extra field, a body past 512 bytes and a searcher without an inbox are refused', async () => {
    const name = handle()
    await phone.turnOn(await phone.account(name))
    const extra = await phone.find(searcher, name, { fields: { inboxId: '0'.repeat(64) } })
    assert.equal(extra.status, 400)
    assert.equal((await json(extra)).error, 'unknown_field')
    const big = await phone.find(searcher, name, { raw: JSON.stringify({ handle: name, pad: 'x'.repeat(600) }) })
    assert.equal(big.status, 413)
    const noInbox = await phone.account(handle(), false)
    const refused = await phone.find(noInbox, name)
    assert.equal(refused.status, 403)
    assert.equal((await json(refused)).error, 'no_inbox')
    const noName = await phone.find(newKeys(), name)
    assert.equal((await json(noName)).error, 'no_name')
    nextMinute()
  })

  it('a deleted account takes its switch with it', async () => {
    const name = handle()
    const person = await phone.account(name)
    await phone.turnOn(person)
    await phone.deleteAccount(person, name)
    assert.equal(await phone.inboxOf(searcher, name), null)
    assert.equal(await findableStore.get(subjectOf(person)), false)
    nextMinute()
  })
})

describe('Lunko Edge · search by @name, network limits (memory)', () => {
  it('7 · past an address or its /24 every account there is refused, and no account count grows', async () => {
    const clock = { now: Date.parse('2026-12-15T09:00:00Z') }
    const names = new MemoryNameStore(() => clock.now)
    const reservations = new MemoryReservationStore(names, () => clock.now)
    const edge = await startEdge(
      { NAME_FIND_NETWORK_ADDRESS: '3', NAME_FIND_NETWORK_WIDE: '5' },
      { names, reservations },
      clock,
    )
    try {
      const phone = client(edge)
      const askers = [await phone.account(handle()), await phone.account(handle()), await phone.account(handle())]
      const accountCount = (keys: Keys) =>
        reservations.counted(
          counterHash(Buffer.from(SECRET, 'base64url'), 'name_find_account', subjectOf(keys), clock.now),
          dayOf(clock.now),
        )
      for (const ip of ['198.51.100.7', '198.51.100.7', '198.51.100.7']) {
        assert.equal((await phone.find(askers[0] as Keys, handle(), { ip })).status, 200)
      }
      const before = await accountCount(askers[1] as Keys)
      const fourth = await phone.find(askers[1] as Keys, handle(), { ip: '198.51.100.7' })
      assert.equal(fourth.status, 429)
      assert.equal((await json(fourth)).error, 'network_limited')
      assert.equal(await accountCount(askers[1] as Keys), before)
      // Two more from the same /24 reach its limit of 5; the sixth is refused for anyone there.
      assert.equal((await phone.find(askers[1] as Keys, handle(), { ip: '198.51.100.8' })).status, 200)
      assert.equal((await phone.find(askers[2] as Keys, handle(), { ip: '198.51.100.9' })).status, 200)
      const sixth = await phone.find(askers[2] as Keys, handle(), { ip: '198.51.100.10' })
      assert.equal((await json(sixth)).error, 'network_limited')
      assert.equal(await accountCount(askers[2] as Keys), 1)
      // Another network is not touched.
      assert.equal((await phone.find(askers[2] as Keys, handle(), { ip: '192.0.2.44' })).status, 200)
    } finally {
      await edge.close()
    }
  })
})

// ------------------------------------------------------------------------------------------------ Postgres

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
if (skip && process.env.EDGE_TEST_REQUIRE_DATABASE === '1') throw new Error(`the database suite cannot run: ${skip}`)

/**
 * The inbox store of this suite. Every spent challenge clears the ones that expired more than five minutes
 * before its clock, in the one table all test files share: an hour behind, these thousands of searches never
 * clear what another file keeps under a clock of its own an hour in the past.
 */
const laggingInboxes = () => createPostgresInboxStore(url, () => Date.now() - 2 * 3_600_000)

/** The median of `values`. */
function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b)
  const middle = Math.floor(sorted.length / 2)
  return sorted.length % 2
    ? (sorted[middle] as number)
    : ((sorted[middle - 1] as number) + (sorted[middle] as number)) / 2
}

describe('Lunko Edge · search by exact @name (Postgres)', { skip }, () => {
  let edge: Edge
  let phone: ReturnType<typeof client>
  const queries: { query: string; parameters: unknown[] }[] = []
  const admitted: unknown[] = []
  let timeoutSeen = ''
  const closers: Array<() => Promise<void>> = []

  before(async () => {
    const findable = createPostgresFindableStore(url, {
      debug: (_connection, query, parameters) => queries.push({ parameters, query }),
      inFindTransaction: async (tx) => {
        const rows = (await tx.unsafe(`select current_setting('statement_timeout') as timeout`)) as {
          timeout: string
        }[]
        timeoutSeen = rows[0]?.timeout ?? ''
      },
    })
    closers.push(() => findable.close?.() ?? Promise.resolve())
    edge = await startEdge(
      {
        NAMES_DATABASE_URL: url,
        NAME_FIND_NETWORK_ADDRESS: '1000000',
        NAME_FIND_NETWORK_WIDE: '1000000',
        NAME_FIND_NEW_PER_DAY: '100000',
      },
      {
        findable,
        inboxes: laggingInboxes(),
        reservations: watchAdmit(createPostgresReservationStore(url), admitted),
      },
    )
    phone = client(edge)
  })
  after(async () => {
    await edge.close()
    for (const close of closers) await close()
  })

  it('1 and 2 · every "not found" is one answer, and the medians of 200 searches each stay within 2 ms or 5 %', async (t) => {
    const sql = connect(url)
    closers.push(() => sql.end({ timeout: 5 }))
    const cases = await notFoundCases(phone, async () => {
      // A reservation not moved to the app is not in edge.names: nothing to prepare.
    })
    const found = handle()
    await phone.turnOn(await phone.account(found))
    const names = [...Object.values(cases), found]
    // Ten searches per searcher fit its minute: enough searchers for 200 rounds.
    const askers = []
    for (let index = 0; index < 162; index += 1) askers.push(await phone.account(handle()))
    const shapes = new Map<string, Awaited<ReturnType<typeof shape>>>()
    const times = new Map<string, number[]>(names.map((name) => [name, []]))
    let asked = 0
    for (let round = 0; round < 200; round += 1) {
      for (const name of names) {
        const asker = askers[Math.floor(asked / NAME_FINDS_PER_MINUTE)] as Keys
        asked += 1
        const nonce = await phone.challenge()
        const started = performance.now()
        const answer = await phone.find(asker, name, { nonce })
        times.get(name)?.push(performance.now() - started)
        const seen = await shape(answer, name)
        if (!shapes.has(name)) shapes.set(name, seen)
        else assert.equal(seen.status, 200)
      }
    }
    const notFound = Object.values(cases).map((name) => shapes.get(name))
    for (const answer of notFound) assert.deepEqual(answer, notFound[0])
    assert.match(notFound[0]?.body ?? '', /"inboxId":null/)
    const medians = names.map((name) => median(times.get(name) ?? []))
    const low = Math.min(...medians)
    const high = Math.max(...medians)
    t.diagnostic(`medians of 200 searches, ms: ${medians.map((value) => value.toFixed(2)).join(' · ')} (found last)`)
    assert.ok(
      high - low <= Math.max(2, low * 0.05),
      `medians ${medians.map((value) => value.toFixed(2)).join(' · ')} ms`,
    )
  })

  it('11 and 12 · counters hold keyed hashes only; the search query never names the searcher', async () => {
    const name = handle()
    const person = await phone.account(name)
    await phone.turnOn(person)
    const asker = await phone.account(handle())
    const ip = '198.51.100.77'
    queries.length = 0
    admitted.length = 0
    assert.equal(await phone.inboxOf(asker, name, ip), person.inboxId)
    assert.equal(timeoutSeen, FIND_STATEMENT_TIMEOUT)
    const subject = subjectOf(asker)
    // The counters: hashes and limits, with neither the name nor the searcher nor the address.
    const counted = JSON.stringify(admitted)
    for (const secret of [name, subject, asker.hex, ip])
      assert.ok(!counted.includes(secret), `counter carries ${secret}`)
    // The search's query carries the name only; the searcher's own query carries the searcher only.
    const search = queries.filter((entry) => entry.query.includes('edge.findable f'))
    assert.equal(search.length, 1)
    assert.deepEqual(search[0]?.parameters, [name])
    for (const entry of queries) {
      const text = `${entry.query} ${JSON.stringify(entry.parameters)}`
      assert.ok(!(text.includes(name) && text.includes(subject)), 'one query names both the searcher and the name')
    }
    const sql = connect(url)
    try {
      const rows = await sql`select * from edge.reservation_limits where day = ${dayOf(Date.now())}::date`
      const table = JSON.stringify(rows)
      for (const secret of [name, subject, asker.hex, ip])
        assert.ok(!table.includes(secret), `the table carries ${secret}`)
    } finally {
      await sql.end({ timeout: 5 })
    }
  })

  it('a deleted account takes its switch with it (on delete cascade)', async () => {
    const name = handle()
    const person = await phone.account(name)
    await phone.turnOn(person)
    await phone.deleteAccount(person, name)
    const sql = connect(url)
    try {
      const rows = await sql`select 1 from edge.findable where owner_subject = ${subjectOf(person)}`
      assert.equal(rows.length, 0)
    } finally {
      await sql.end({ timeout: 5 })
    }
    assert.equal(await phone.inboxOf(await phone.account(handle()), name), null)
  })

  it('7 · network limits stop every account behind one address or /24, and count nothing of theirs', async () => {
    const limited = await startEdge(
      { NAMES_DATABASE_URL: url, NAME_FIND_NETWORK_ADDRESS: '3', NAME_FIND_NETWORK_WIDE: '5' },
      { inboxes: laggingInboxes() },
    )
    try {
      const there = client(limited)
      const octet = 1 + Math.floor(Math.random() * 200)
      const net = `10.${octet}.${Math.floor(Math.random() * 250)}`
      const askers = [await there.account(handle()), await there.account(handle()), await there.account(handle())]
      for (let count = 0; count < 3; count += 1) {
        assert.equal((await there.find(askers[0] as Keys, handle(), { ip: `${net}.7` })).status, 200)
      }
      const fourth = await there.find(askers[1] as Keys, handle(), { ip: `${net}.7` })
      assert.equal((await json(fourth)).error, 'network_limited')
      assert.equal((await there.find(askers[1] as Keys, handle(), { ip: `${net}.8` })).status, 200)
      assert.equal((await there.find(askers[2] as Keys, handle(), { ip: `${net}.9` })).status, 200)
      const sixth = await there.find(askers[2] as Keys, handle(), { ip: `${net}.10` })
      assert.equal((await json(sixth)).error, 'network_limited')
      const store = createPostgresReservationStore(url)
      try {
        const count = await store.counted(
          counterHash(Buffer.from(SECRET, 'base64url'), 'name_find_account', subjectOf(askers[2] as Keys), Date.now()),
          dayOf(Date.now()),
        )
        assert.equal(count, 1)
      } finally {
        await store.close?.()
      }
    } finally {
      await limited.close()
    }
  })
})

/** The reservation store with every `admit` recorded: what the counters carry into the database. */
function watchAdmit(store: ReservationStore, into: unknown[]): ReservationStore {
  return new Proxy(store, {
    get(target, key, receiver) {
      const value = Reflect.get(target, key, receiver)
      if (key !== 'admit' || typeof value !== 'function') return value
      return (...args: unknown[]) => {
        into.push(args)
        return (value as (...a: unknown[]) => unknown).apply(target, args)
      }
    },
  })
}
