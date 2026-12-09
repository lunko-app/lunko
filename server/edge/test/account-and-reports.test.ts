// T-190: `POST /account/delete`, `POST /reports` and `POST /admin/reports`, in memory.
// Deleting an account deletes its @name, its inbox and wallet bindings at once and holds the name's
// form for the period of PRIVACY; a report stores only what the person sent, with the @name Edge reads
// for the inbox itself; the operator panel shows reports without an inbox, a key subject or an id.

import assert from 'node:assert/strict'
import { createHash, randomBytes } from 'node:crypto'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { after, before, describe, it } from 'node:test'

import { NAME_HOLD_MS } from '../src/accounts.ts'
import { createEdgeApp } from '../src/app.ts'
import { keySubject, SIGNED_MESSAGE } from '../src/auth.ts'
import { loadConfig } from '../src/config.ts'
import { MemoryInboxStore } from '../src/inboxes.ts'
import { MemoryNameStore } from '../src/names.ts'
import { MemoryReservationStore } from '../src/reservations.ts'
import { REPORT_KEEP_MS, REPORT_MAX_MESSAGES, REPORTS_PER_DAY } from '../src/reports.ts'
import { signInMessageText, type WalletChallenge } from '../src/siws.ts'
import { MemoryWalletStore } from '../src/wallets.ts'
import { newIdentity, signAsIdentity, type Identity } from './fake-identity.ts'
import { MAINNET, newKeys, signWith, type Keys } from './fake-mainnet.ts'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const json = async (response: Response): Promise<any> => response.json()
const START = Date.parse('2026-12-09T10:00:00Z')
const DAY_MS = 86_400_000
const admin = newKeys()

async function startEdge() {
  const clock = { now: START }
  const now = () => clock.now
  const names = new MemoryNameStore(now)
  const wallets = new MemoryWalletStore(now)
  const inboxes = new MemoryInboxStore(now)
  const logs: string[] = []
  const config = loadConfig({
    ADMIN_WALLETS: admin.address,
    AUTH_CHALLENGE_SECRET: randomBytes(32).toString('base64url'),
    RATE_LIMIT_PER_MINUTE: '1000000',
    RPC_MAINNET_URL: MAINNET,
    // The .skr hold is over, so claiming a name reads nothing on mainnet.
    SKR_HOLD_UNTIL: '2026-01-01T00:00:00Z',
  })
  const app = createEdgeApp(config, {
    fetchImpl: async () => {
      throw new Error('these routes call no provider')
    },
    inboxes,
    log: (line) => logs.push(line),
    names,
    now,
    reservations: new MemoryReservationStore(names, now),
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
  return { app, clock, inboxes, logs, names, post, wallets, close: () => server.close() }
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

async function report(edge: Edge, from: Keys, text: string, signed?: (nonce: string) => string) {
  const nonce = await nonceOf(edge)
  const parsed = JSON.parse(text) as { inboxId?: string }
  const digest = createHash('sha256').update(text, 'utf8').digest('hex')
  const message = signed ? signed(nonce) : SIGNED_MESSAGE.report(parsed.inboxId ?? '', digest, nonce)
  return edge.post('/reports', {
    nonce,
    publicKey: from.hex,
    report: text,
    signature: signWith(from, message).toString('hex'),
  })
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
    assert.ok(edge.logs.every((line) => !line.includes('olena')), 'no @name in the log')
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
  })
})

describe('Lunko Edge · reports', () => {
  let edge: Edge
  let reporter: Person
  let reported: Person
  before(async () => {
    edge = await startEdge()
    reporter = await person(edge, 'reporter_a')
    reported = await person(edge, 'spammer_b')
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
      await report(edge, reporter.device, otherText, (nonce) => SIGNED_MESSAGE.report(reported.identity.inboxId, digest, nonce)),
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

  it('limits reports per account per day', async () => {
    const busy = await person(edge, 'busy_reporter')
    const target = await person(edge, 'target_d')
    for (let index = 0; index < REPORTS_PER_DAY; index += 1) {
      assert.equal((await report(edge, busy.device, reportText(target))).status, 201)
    }
    const answer = await report(edge, busy.device, reportText(target))
    await refused(answer, 429, 'rate_limited')
  })

  it('deletes reports once their keeping period is over', async () => {
    const before = await json(await edge.post('/admin/reports', { token: await adminToken(edge) }))
    assert.ok(before.total > 0)
    edge.clock.now += REPORT_KEEP_MS + 1000
    const swept = await edge.app.sweep()
    assert.equal(swept.reports.removed, before.total)
    const after = await json(await edge.post('/admin/reports', { token: await adminToken(edge) }))
    assert.equal(after.total, 0)
    edge.clock.now = START
  })
})
