// `POST /account/delete`, `POST /reports` and `POST /admin/reports`, in memory.
// Deleting an account deletes its @name, its inbox and wallet bindings at once and holds the name's
// form for the hold period; a report stores only what the person sent, with the @name Edge reads
// for the inbox itself; the operator panel shows reports without an inbox, a key subject or an id.

import assert from 'node:assert/strict'
import { createHash, randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { after, before, describe, it } from 'node:test'

import { MemoryAccountStore, NAME_HOLD_MS } from '../src/accounts.ts'
import { MemoryFeedbackStore } from '../src/feedback.ts'
import { createEdgeApp, VERSION } from '../src/app.ts'
import { keySubject, SIGNED_MESSAGE } from '../src/auth.ts'
import { loadConfig } from '../src/config.ts'
import { MemoryInboxStore } from '../src/inboxes.ts'
import { MemoryNameStore } from '../src/names.ts'
import { NETWORK_LIMITS, secondsToMidnight } from '../src/network-limits.ts'
import { MemoryReservationStore } from '../src/reservations.ts'
import {
  MemoryReportStore,
  parseReport,
  REPORT_KEEP_MS,
  REPORT_MAX_BYTES,
  REPORT_MAX_MESSAGES,
  REPORT_MAX_TEXT,
  REPORTS_PER_DAY,
  REPORTS_PER_DAY_ALL,
  type ReportBody,
  type ReportStore,
} from '../src/reports.ts'
import { signInMessageText, type WalletChallenge } from '../src/siws.ts'
import { MemoryWalletStore } from '../src/wallets.ts'
import { newIdentity, signAsIdentity, type Identity } from './fake-identity.ts'
import { MAINNET, newKeys, signWith, type Keys } from './fake-mainnet.ts'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const json = async (response: Response): Promise<any> => response.json()
const START = Date.parse('2026-12-09T10:00:00Z')
const DAY_MS = 86_400_000
const CRON_SECRET = 'c'.repeat(32)
const admin = newKeys()

type SweepPart = 'reports' | 'feedback' | 'holds' | 'reservations'

/**
 * Edge on memory stores. `broken` makes one part of the sweep throw; `reports` replaces the report
 * store. The sweep's parts note themselves in `ran`, in the order they run.
 */
async function startEdge(options: { broken?: SweepPart; reports?: ReportStore } = {}) {
  const clock = { now: START }
  const now = () => clock.now
  const names = new MemoryNameStore(now)
  const wallets = new MemoryWalletStore(now)
  const inboxes = new MemoryInboxStore(now)
  const reservations = new MemoryReservationStore(names, now)
  const accounts = new MemoryAccountStore({ inboxes, names, wallets }, now)
  const memoryReports = new MemoryReportStore({ inboxes, names }, now)
  const ran: SweepPart[] = []
  const step = (part: SweepPart) => {
    ran.push(part)
    if (options.broken === part) throw new Error(`${part} is down`)
  }
  const sweepReports = memoryReports.sweep.bind(memoryReports)
  memoryReports.sweep = async (before: number) => (step('reports'), sweepReports(before))
  const feedback = new MemoryFeedbackStore(now)
  const sweepFeedback = feedback.sweep.bind(feedback)
  feedback.sweep = async (day: string) => (step('feedback'), sweepFeedback(day))
  const endHolds = accounts.endHolds.bind(accounts)
  accounts.endHolds = async () => (step('holds'), endHolds())
  const sweepReservations = reservations.sweep.bind(reservations)
  reservations.sweep = async (input) => (step('reservations'), sweepReservations(input))
  const logs: string[] = []
  const config = loadConfig({
    ADMIN_WALLETS: admin.address,
    AUTH_CHALLENGE_SECRET: randomBytes(32).toString('base64url'),
    CRON_SECRET,
    RATE_LIMIT_PER_MINUTE: '1000000',
    RPC_MAINNET_URL: MAINNET,
    // The .skr hold is over, so claiming a name reads nothing on mainnet.
    SKR_HOLD_UNTIL: '2026-01-01T00:00:00Z',
  })
  const app = createEdgeApp(config, {
    accounts,
    feedback,
    fetchImpl: async () => {
      throw new Error('these routes call no provider')
    },
    inboxes,
    log: (line) => logs.push(line),
    names,
    now,
    reports: options.reports ?? memoryReports,
    reservations,
    wallets,
  })
  const server = createServer((req, res) => void app.handle(req, res))
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  const post = (path: string, body: unknown) =>
    fetch(`${base}${path}`, {
      body: typeof body === 'string' ? body : JSON.stringify(body),
      headers: { 'content-type': 'application/json' },
      method: 'POST',
    })
  const cron = () => fetch(`${base}/cron/sweep`, { headers: { authorization: `Bearer ${CRON_SECRET}` } })
  return { app, clock, cron, inboxes, logs, names, post, ran, wallets, close: () => server.close() }
}

type Edge = Awaited<ReturnType<typeof startEdge>>

interface Person {
  device: Keys
  handle: string
  identity: Identity
}

async function nonceOf(edge: Edge): Promise<string> {
  return (await json(await edge.post('/auth/challenge', {}))).nonce as string
}

/** A person with a @name and a bound inbox, as the app makes one. */
async function person(edge: Edge, handle: string): Promise<Person> {
  const device = newKeys()
  let nonce = await nonceOf(edge)
  const claimed = await edge.post('/names', {
    handle,
    nonce,
    publicKey: device.hex,
    signature: signWith(device, SIGNED_MESSAGE.nameClaim(handle, nonce)).toString('hex'),
  })
  assert.equal(claimed.status, 201, `claim ${handle}`)
  const identity = newIdentity()
  nonce = await nonceOf(edge)
  const text = SIGNED_MESSAGE.inboxBind(handle, identity.inboxId, nonce)
  const bound = await edge.post('/inbox/bind', {
    identitySignature: signAsIdentity(identity, text),
    inboxId: identity.inboxId,
    nonce,
    publicKey: device.hex,
    signature: signWith(device, text).toString('hex'),
  })
  assert.equal(bound.status, 200, `bind ${handle}`)
  return { device, handle, identity }
}

async function claim(edge: Edge, handle: string, device = newKeys()): Promise<Response> {
  const nonce = await nonceOf(edge)
  return edge.post('/names', {
    handle,
    nonce,
    publicKey: device.hex,
    signature: signWith(device, SIGNED_MESSAGE.nameClaim(handle, nonce)).toString('hex'),
  })
}

async function deleteAccount(edge: Edge, device: Keys, handle: string, text?: (nonce: string) => string) {
  const nonce = await nonceOf(edge)
  return edge.post('/account/delete', {
    handle,
    nonce,
    publicKey: device.hex,
    signature: signWith(device, (text ?? ((n) => SIGNED_MESSAGE.accountDelete(handle, n)))(nonce)).toString('hex'),
  })
}

/** Is `inboxId` @handle's, as another account asks. */
async function isBound(edge: Edge, asker: Keys, handle: string, inboxId: string): Promise<boolean> {
  const nonce = await nonceOf(edge)
  const answer = await edge.post('/names/inbox', {
    handle,
    inboxId,
    nonce,
    publicKey: asker.hex,
    signature: signWith(asker, SIGNED_MESSAGE.inboxCheck(handle, inboxId, nonce)).toString('hex'),
  })
  assert.equal(answer.status, 200)
  return (await json(answer)).bound as boolean
}

const hex = (bytes: number) => randomBytes(bytes).toString('hex')

function reportText(about: Person, overrides: Record<string, unknown> = {}) {
  return JSON.stringify({
    v: 1,
    inboxId: about.identity.inboxId,
    conversationId: hex(16),
    reason: 'scam',
    messages: [
      { id: hex(32), sentAt: new Date(START - 60_000).toISOString(), author: 'reported', text: 'Send me 2 SOL first' },
      { id: hex(32), sentAt: new Date(START - 30_000).toISOString(), author: 'reporter', text: 'Why?' },
    ],
    ...overrides,
  })
}

/** The body of `POST /reports`: `text` signed by `from` over a fresh challenge. */
async function reportBody(edge: Edge, from: Keys, text: string, signed?: (nonce: string) => string) {
  const nonce = await nonceOf(edge)
  const parsed = JSON.parse(text) as { inboxId?: string }
  const digest = createHash('sha256').update(text, 'utf8').digest('hex')
  const message = signed ? signed(nonce) : SIGNED_MESSAGE.report(parsed.inboxId ?? '', digest, nonce)
  return { nonce, publicKey: from.hex, report: text, signature: signWith(from, message).toString('hex') }
}

async function report(edge: Edge, from: Keys, text: string, signed?: (nonce: string) => string) {
  return edge.post('/reports', await reportBody(edge, from, text, signed))
}

/** A report text about an inbox nobody holds, with one message of `text`. */
function reportAbout(inboxId: string, text = 'Send me 2 SOL first') {
  return JSON.stringify({
    v: 1,
    inboxId,
    conversationId: hex(16),
    reason: 'spam',
    messages: [{ id: hex(32), sentAt: new Date(START - 60_000).toISOString(), author: 'reported', text }],
  })
}

function retryAfter(response: Response): number {
  return Number(response.headers.get('retry-after'))
}

async function adminToken(edge: Edge): Promise<string> {
  const challenge = (await json(await edge.post('/admin/challenge', {}))) as WalletChallenge
  const message = Buffer.from(signInMessageText(challenge, admin.address), 'utf8')
  const answer = await edge.post('/admin/session', {
    wallet: {
      address: admin.address,
      message: message.toString('base64'),
      signature: signWith(admin, message.toString('utf8')).toString('base64'),
    },
  })
  assert.equal(answer.status, 200)
  return (await json(answer)).token as string
}

async function refused(response: Response, status: number, error: string) {
  assert.equal(response.status, status, error)
  assert.equal((await json(response)).error, error)
}

describe('Lunko Edge · account deletion', () => {
  let edge: Edge
  before(async () => {
    edge = await startEdge()
  })
  after(() => edge.close())

  it('deletes the @name, the inbox and wallet bindings at once, and the key gets no more tokens', async () => {
    const olena = await person(edge, 'olena_k')
    const asker = await person(edge, 'asker_one')
    const subject = keySubject(Buffer.from(olena.device.hex, 'hex'))
    await edge.wallets.bind(subject, admin.address)
    assert.equal(await isBound(edge, asker.device, 'olena_k', olena.identity.inboxId), true)

    const answer = await deleteAccount(edge, olena.device, 'olena_k')
    assert.equal(answer.status, 200)
    assert.deepEqual(await json(answer), { deleted: true })

    assert.equal(await edge.names.nameOf(subject), null)
    assert.equal(await edge.wallets.get(subject), null)
    assert.equal(await edge.inboxes.get(subject), null)
    assert.equal(await isBound(edge, asker.device, 'olena_k', olena.identity.inboxId), false)
    const nonce = await nonceOf(edge)
    await refused(
      await edge.post('/auth/messaging-token', {
        nonce,
        publicKey: olena.device.hex,
        signature: signWith(olena.device, SIGNED_MESSAGE.messagingToken(nonce)).toString('hex'),
      }),
      403,
      'no_name',
    )
    // Asked again after a lost answer: nothing is left, and the answer is the same.
    assert.deepEqual(await json(await deleteAccount(edge, olena.device, 'olena_k')), { deleted: true })
    // Nothing in the log names the person.
    assert.ok(
      edge.logs.every((line) => !line.includes('olena')),
      'no @name in the log',
    )
  })

  it('holds the name and its look-alikes for the hold period, then frees it', async () => {
    const petro = await person(edge, 'petro_1')
    assert.equal((await deleteAccount(edge, petro.device, 'petro_1')).status, 200)
    const check = async (handle: string) => json(await edge.post('/names/check', { handle }))
    assert.deepEqual(await check('petro_1'), { available: false, handle: 'petro_1', reason: 'taken' })
    await refused(await claim(edge, 'petro_1'), 409, 'taken')
    await refused(await claim(edge, 'petro_l'), 409, 'taken')
    await refused(await claim(edge, 'petrol'), 409, 'taken')
    // The same key cannot take it back either: the hold is for everybody.
    await refused(await claim(edge, 'petro_1', petro.device), 409, 'taken')

    edge.clock.now += NAME_HOLD_MS - DAY_MS
    await refused(await claim(edge, 'petro_1'), 409, 'taken')
    edge.clock.now += 2 * DAY_MS
    assert.deepEqual(await check('petro_1'), { available: true, handle: 'petro_1' })
    const swept = await edge.app.sweep()
    assert.ok(swept.holds.ended >= 1, 'the sweep ends holds whose time passed')
    assert.equal((await claim(edge, 'petro_1')).status, 201, 'free again after the hold')
    edge.clock.now = START
  })

  it('deletes only the name the person confirmed, signed for this purpose', async () => {
    const ivan = await person(edge, 'ivan_s')
    await refused(await deleteAccount(edge, ivan.device, 'olha_s'), 409, 'not_your_name')
    await refused(
      await deleteAccount(edge, ivan.device, 'ivan_s', (nonce) => SIGNED_MESSAGE.nameClaim('ivan_s', nonce)),
      401,
      'invalid_signature',
    )
    // A key without an account has nothing to delete: the answer says so, and nobody else's name goes.
    const stranger = newKeys()
    assert.deepEqual(await json(await deleteAccount(edge, stranger, 'ivan_s')), { deleted: true })
    assert.equal(await edge.names.nameOf(keySubject(Buffer.from(ivan.device.hex, 'hex'))), 'ivan_s', 'still there')
    // The store too deletes only the name it is given, never whatever name the key holds.
    const subject = keySubject(Buffer.from(ivan.device.hex, 'hex'))
    assert.equal(await edge.app.accounts.delete(subject, 'olha_s'), null)
    assert.equal(await edge.names.nameOf(subject), 'ivan_s', 'another name deletes nothing')
  })

  it('spends its challenge: the same signed request deletes once', async () => {
    const maria = await person(edge, 'maria_v')
    const nonce = await nonceOf(edge)
    const body = {
      handle: 'maria_v',
      nonce,
      publicKey: maria.device.hex,
      signature: signWith(maria.device, SIGNED_MESSAGE.accountDelete('maria_v', nonce)).toString('hex'),
    }
    assert.equal((await edge.post('/account/delete', body)).status, 200)
    await refused(await edge.post('/account/delete', body), 409, 'nonce_used')
    // A lost answer is asked again with a new challenge, and gets the same answer as the first time.
    assert.deepEqual(await json(await deleteAccount(edge, maria.device, 'maria_v')), { deleted: true })
  })
})

describe('Lunko Edge · reports', () => {
  let edge: Edge
  let reporter: Person
  let reported: Person
  let fresh: Person
  before(async () => {
    edge = await startEdge()
    reporter = await person(edge, 'reporter_a')
    reported = await person(edge, 'spammer_b')
    fresh = await person(edge, 'fresh_e')
  })
  after(() => edge.close())

  it('stores a signed report and shows it in the panel with the @name Edge read for the inbox', async () => {
    const answer = await report(edge, reporter.device, reportText(reported))
    assert.equal(answer.status, 201)
    assert.deepEqual(await json(answer), { received: true }, 'the same answer whoever the inbox is')

    const token = await adminToken(edge)
    const page = await json(await edge.post('/admin/reports', { token }))
    assert.equal(page.unverified, true)
    assert.equal(page.total, 1)
    const [item] = page.items
    assert.equal(item.handle, 'spammer_b')
    assert.equal(item.account, 'active')
    assert.equal(item.reason, 'scam')
    assert.deepEqual(item.window, { reporters: 1, reports: 1 })
    assert.deepEqual(
      item.messages.map((message: { author: string; text: string }) => [message.author, message.text]),
      [
        ['reported', 'Send me 2 SOL first'],
        ['reporter', 'Why?'],
      ],
    )
    const raw = JSON.stringify(page)
    assert.ok(!raw.includes(reported.identity.inboxId), 'no inbox in the panel')
    assert.ok(!raw.includes('k1_'), 'no key subject in the panel')
    assert.ok(!/"(id|conversationId)":"[0-9a-f]{16,}"/.test(raw), 'no message or conversation id')
    // No message text and no @name in the log.
    assert.ok(edge.logs.every((line) => !line.includes('SOL first') && !line.includes('spammer')))
  })

  it('refuses a text other than the one signed, unknown fields, too many messages and the own inbox', async () => {
    const signedText = reportText(reported)
    const otherText = reportText(reported, { reason: 'spam' })
    const digest = createHash('sha256').update(signedText, 'utf8').digest('hex')
    await refused(
      await report(edge, reporter.device, otherText, (nonce) =>
        SIGNED_MESSAGE.report(reported.identity.inboxId, digest, nonce),
      ),
      401,
      'invalid_signature',
    )
    await refused(await report(edge, reporter.device, reportText(reported, { phone: '+380' })), 400, 'invalid_report')
    const many = Array.from({ length: REPORT_MAX_MESSAGES + 1 }, (_, index) => ({
      author: 'reported',
      id: hex(32),
      sentAt: new Date(START - index * 1000).toISOString(),
      text: `m${index}`,
    }))
    await refused(await report(edge, reporter.device, reportText(reported, { messages: many })), 400, 'invalid_report')
    await refused(await report(edge, reporter.device, reportText(reporter)), 400, 'own_inbox')
    await refused(await report(edge, newKeys(), reportText(reported)), 403, 'no_name')
  })

  it('shows the account as deleted once the reported person deletes it, and counts reporters', async () => {
    const second = await person(edge, 'reporter_c')
    assert.equal((await report(edge, second.device, reportText(reported, { reason: 'spam' }))).status, 201)
    assert.equal((await deleteAccount(edge, reported.device, 'spammer_b')).status, 200)
    const page = await json(await edge.post('/admin/reports', { token: await adminToken(edge) }))
    const newest = page.items[0]
    assert.equal(newest.handle, 'spammer_b', 'the name as it was when the report came')
    assert.equal(newest.account, 'deleted')
    assert.deepEqual(newest.window, { reporters: 2, reports: 2 })
  })

  it('pages newest first, and the panel needs a session', async () => {
    await refused(await edge.post('/admin/reports', {}), 401, 'invalid_session')
    const token = await adminToken(edge)
    const first = await json(await edge.post('/admin/reports', { limit: 1, token }))
    assert.equal(first.items.length, 1)
    assert.ok(first.next)
    const second = await json(await edge.post('/admin/reports', { cursor: first.next, limit: 1, token }))
    assert.equal(second.items.length, 1)
    assert.notEqual(second.items[0].id, first.items[0].id)
    assert.ok(Number(second.items[0].id) < Number(first.items[0].id))
  })

  it('refuses U+0000 and half of a surrogate pair in a message, which the database cannot keep', async () => {
    const message = (text: string) => ({ author: 'reported', id: hex(32), sentAt: new Date(START).toISOString(), text })
    for (const text of ['seed\u0000phrase', 'ends with half \ud83d', '\ude42 starts with the other half']) {
      const answer = await report(edge, reporter.device, reportText(reported, { messages: [message(text)] }))
      await refused(answer, 400, 'invalid_report')
    }
    // A whole pair is a character like any other.
    const whole = await report(edge, fresh.device, reportText(reported, { messages: [message('pay me 🙂 now')] }))
    assert.equal(whole.status, 201)
  })

  it('answers invalid_report for every field of the report, the inbox too', async () => {
    await refused(
      await report(edge, reporter.device, reportText(reported, { inboxId: 'AB'.repeat(32) })),
      400,
      'invalid_report',
    )
    await refused(await report(edge, reporter.device, reportText(reported, { inboxId: 7 })), 400, 'invalid_report')
  })

  it('takes a report up to the byte budget the app fits it into, and refuses one byte more', () => {
    /** A report of eight messages exactly `bytes` long in UTF-8. */
    const sized = (bytes: number) => {
      const ids = Array.from({ length: 8 }, () => hex(32))
      const build = (texts: string[]) =>
        JSON.stringify({
          v: 1,
          inboxId: 'ee'.repeat(32),
          conversationId: 'cd'.repeat(16),
          reason: 'spam',
          messages: texts.map((text, index) => ({
            id: ids[index],
            sentAt: new Date(START).toISOString(),
            author: 'reported',
            text,
          })),
        })
      let left = bytes - Buffer.byteLength(build(ids.map(() => '')))
      return build(
        ids.map(() => {
          const length = Math.min(REPORT_MAX_TEXT, left)
          left -= length
          return 'a'.repeat(length)
        }),
      )
    }
    assert.equal(Buffer.byteLength(sized(REPORT_MAX_BYTES)), REPORT_MAX_BYTES)
    assert.equal(parseReport(sized(REPORT_MAX_BYTES), START).messages.length, 8)
    assert.throws(() => parseReport(sized(REPORT_MAX_BYTES + 1), START), /too long/)
  })

  it('spends its challenge: the same signed report is stored once', async () => {
    const body = await reportBody(edge, fresh.device, reportAbout(hex(32)))
    assert.equal((await edge.post('/reports', body)).status, 201)
    await refused(await edge.post('/reports', body), 409, 'nonce_used')
  })

  it('deletes reports once their keeping period is over: 30 days', async () => {
    assert.equal(REPORT_KEEP_MS, 30 * DAY_MS, 'PRIVACY «Строки зберігання», row «Скарги»')
    const before = await json(await edge.post('/admin/reports', { token: await adminToken(edge) }))
    assert.ok(before.total > 0)
    edge.clock.now = START + REPORT_KEEP_MS - 60_000
    assert.equal((await edge.app.sweep()).reports.removed, 0, 'kept until the 30 days are over')
    edge.clock.now = START + REPORT_KEEP_MS + 1000
    const swept = await edge.app.sweep()
    assert.equal(swept.reports.removed, before.total)
    const after = await json(await edge.post('/admin/reports', { token: await adminToken(edge) }))
    assert.equal(after.total, 0)
    edge.clock.now = START
  })
})

describe('Lunko Edge · report limits, counted with the reports', () => {
  let edge: Edge
  before(async () => {
    edge = await startEdge()
  })
  after(() => edge.close())

  it('takes one report of an inbox a day from one account, and the next one after 24 hours', async () => {
    const olha = await person(edge, 'olha_rep')
    const inbox = hex(32)
    assert.equal((await report(edge, olha.device, reportAbout(inbox))).status, 201)
    edge.clock.now += 3_600_000
    const again = await report(edge, olha.device, reportAbout(inbox, 'and again'))
    await refused(again, 409, 'already_reported')
    assert.equal(retryAfter(again), 23 * 3600, 'when the first report is 24 hours old')
    // Another account may report the same inbox; the same account another one.
    assert.equal((await report(edge, (await person(edge, 'taras_rep')).device, reportAbout(inbox))).status, 201)
    assert.equal((await report(edge, olha.device, reportAbout(hex(32)))).status, 201)
    edge.clock.now = START + DAY_MS + 1
    assert.equal((await report(edge, olha.device, reportAbout(inbox, 'a day later'))).status, 201)
    edge.clock.now = START
  })

  it('limits reports per account per day, and lets the next in when the oldest is 24 hours old', async () => {
    edge.clock.now = START + 2 * DAY_MS
    const busy = await person(edge, 'busy_reporter')
    for (let index = 0; index < REPORTS_PER_DAY; index += 1) {
      assert.equal((await report(edge, busy.device, reportAbout(hex(32)))).status, 201)
      edge.clock.now += 60_000
    }
    const answer = await report(edge, busy.device, reportAbout(hex(32)))
    await refused(answer, 429, 'rate_limited')
    assert.equal(retryAfter(answer), DAY_MS / 1000 - REPORTS_PER_DAY * 60)
    edge.clock.now = START + 3 * DAY_MS + 1
    assert.equal((await report(edge, busy.device, reportAbout(hex(32)))).status, 201)
    edge.clock.now = START
  })

  it('stores at most REPORTS_PER_DAY_ALL reports a day from everyone together', async () => {
    const clock = { now: START }
    const now = () => clock.now
    const store = new MemoryReportStore({ inboxes: new MemoryInboxStore(now), names: new MemoryNameStore(now) }, now)
    const about = (): ReportBody => ({ conversationId: hex(16), inboxId: hex(32), messages: [], reason: 'spam' })
    for (let index = 0; index < REPORTS_PER_DAY_ALL; index += 1) {
      clock.now = START + index
      assert.equal((await store.add(`k1_${String(index).padStart(32, '0')}`, about())).status, 'stored')
    }
    const full = await store.add(`k1_${'z'.repeat(32)}`, about())
    assert.deepEqual(full, { retryAfterMs: DAY_MS - (REPORTS_PER_DAY_ALL - 1), status: 'full' })
    clock.now = START + DAY_MS + 1
    assert.equal((await store.add(`k1_${'z'.repeat(32)}`, about())).status, 'stored', 'the oldest left the day')

    // Over HTTP that is "try again later", with when.
    const busy = await startEdge({
      reports: { add: async () => full, kind: 'memory', page: store.page.bind(store), sweep: async () => 0 },
    })
    try {
      const reporter = await person(busy, 'nadia_rep')
      const answer = await report(busy, reporter.device, reportAbout(hex(32)))
      await refused(answer, 503, 'reports_busy')
      assert.equal(retryAfter(answer), Math.ceil((DAY_MS - (REPORTS_PER_DAY_ALL - 1)) / 1000))
    } finally {
      busy.close()
    }
  })
})

describe('Lunko Edge · reports from one network', () => {
  it('counts reports a UTC day per network too, so new accounts do not lift the limit', async () => {
    const edge = await startEdge()
    try {
      const { address } = NETWORK_LIMITS.report
      // Each account sends its own daily share; the network stops them all at its limit.
      const reporters = await Promise.all(
        Array.from({ length: Math.ceil(address / REPORTS_PER_DAY) + 1 }, (_, n) => person(edge, `reporter_${n}x`)),
      )
      let stored = 0
      for (const reporter of reporters) {
        for (let n = 0; n < REPORTS_PER_DAY && stored < address; n += 1) {
          assert.equal((await report(edge, reporter.device, reportAbout(hex(32)))).status, 201)
          stored += 1
        }
      }
      const last = reporters.at(-1) as Person
      const answer = await report(edge, last.device, reportAbout(hex(32)))
      await refused(answer, 429, 'rate_limited')
      assert.equal(retryAfter(answer), secondsToMidnight(edge.clock.now))
      // A report refused by the account's own limit counts nothing in the network.
      edge.clock.now += DAY_MS
      const first = reporters[0] as Person
      for (let n = 0; n < REPORTS_PER_DAY; n += 1) {
        assert.equal((await report(edge, first.device, reportAbout(hex(32)))).status, 201)
      }
      for (let n = 0; n < 3; n += 1)
        await refused(await report(edge, first.device, reportAbout(hex(32))), 429, 'rate_limited')
      for (let n = REPORTS_PER_DAY; n < address; n += 1) {
        assert.equal((await report(edge, last.device, reportAbout(hex(32)))).status, 201, `report ${n} of the day`)
      }
    } finally {
      edge.close()
    }
  })
})

describe('Lunko Edge · the sweep runs its four parts on their own', () => {
  it('runs reports first, then the feedback counters, then holds, then reservations', async () => {
    const edge = await startEdge()
    try {
      const run = await edge.cron()
      assert.equal(run.status, 200)
      assert.deepEqual(edge.ran, ['reports', 'feedback', 'holds', 'reservations'])
      assert.equal((await json(run)).failed, undefined)
    } finally {
      edge.close()
    }
  })

  for (const broken of ['reservations', 'reports', 'feedback', 'holds'] as const) {
    it(`keeps the other parts when ${broken} fails, and tells the scheduler`, async () => {
      const edge = await startEdge({ broken })
      try {
        const who = await person(edge, 'sweep_reporter')
        const gone = await person(edge, 'sweep_gone')
        assert.equal((await report(edge, who.device, reportAbout(hex(32)))).status, 201)
        assert.equal((await deleteAccount(edge, gone.device, 'sweep_gone')).status, 200)
        edge.clock.now = START + Math.max(REPORT_KEEP_MS, NAME_HOLD_MS) + 1000

        const run = await edge.cron()
        assert.equal(run.status, 500)
        const body = await json(run)
        assert.equal(body.error, 'sweep_failed')
        assert.deepEqual(body.failed, [broken])
        assert.deepEqual(edge.ran, ['reports', 'feedback', 'holds', 'reservations'], 'every part ran')
        assert.equal(body.reports.removed, broken === 'reports' ? 0 : 1)
        assert.equal(body.holds.ended, broken === 'holds' ? 0 : 1)
        const page = await json(await edge.post('/admin/reports', { token: await adminToken(edge) }))
        assert.equal(page.total, broken === 'reports' ? 1 : 0, 'an expired report goes whatever else fails')
        assert.ok(edge.logs.includes(`sweep ${broken} failed Error`))
      } finally {
        edge.close()
      }
    })
  }
})

describe('Lunko Edge · version', () => {
  it('says the same version in the code, package.json and package-lock.json', () => {
    const read = (file: string) => JSON.parse(readFileSync(new URL(`../${file}`, import.meta.url), 'utf8'))
    const lock = read('package-lock.json')
    assert.equal(read('package.json').version, VERSION)
    assert.equal(lock.version, VERSION)
    assert.equal(lock.packages[''].version, VERSION)
  })
})
