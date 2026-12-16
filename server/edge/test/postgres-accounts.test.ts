// Account deletion and reports against a real database: the holds, the reports and the row-level
// policies of sql/2026-12-10-account-deletion-and-reports.sql. Runs only when EDGE_TEST_DATABASE_URL points
// at a local database with every migration applied, as the `lunko_edge` role; never against a live one.

import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { after, before, describe, it } from 'node:test'

import postgres from 'postgres'

import { createPostgresAccountStore, NAME_HOLD_MS, type AccountStore } from '../src/accounts.ts'
import { createPostgresInboxStore, type InboxStore } from '../src/inboxes.ts'
import { createPostgresNameStore, type NameStore, skeleton } from '../src/names.ts'
import {
  createPostgresReportStore,
  parseReport,
  REPORT_KEEP_MS,
  REPORT_SWEEP_BATCH,
  REPORTS_PER_DAY,
  REPORTS_PER_DAY_ALL,
  type ReportBody,
  type ReportStore,
} from '../src/reports.ts'
import { createPostgresReservationStore, newCard, type ReservationStore } from '../src/reservations.ts'
import { createPostgresWalletStore, type WalletStore } from '../src/wallets.ts'
import { newKeys } from './fake-mainnet.ts'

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

const deviceSubject = () => `k1_${randomBytes(24).toString('base64url')}`
const handle = () => `q${randomBytes(5).toString('hex')}`
const inbox = () => randomBytes(32).toString('hex')
const hex = (bytes = 16) => randomBytes(bytes).toString('hex')
const DAY_MS = 86_400_000

function report(reportedInbox: string, text = 'send me your seed phrase'): ReportBody {
  return {
    conversationId: hex(),
    inboxId: reportedInbox,
    messages: [{ author: 'reported', id: hex(32), sentAt: new Date().toISOString(), text }],
    reason: 'scam',
  }
}

describe('Postgres: account deletion and reports', { skip }, () => {
  let names: NameStore
  let inboxes: InboxStore
  let wallets: WalletStore
  let accounts: AccountStore
  let reports: ReportStore
  let reservations: ReservationStore
  let raw: postgres.Sql

  /** A person with an app name and a bound inbox. */
  async function person() {
    const subject = deviceSubject()
    const name = handle()
    assert.equal((await names.claim(name, subject)).status, 'claimed')
    const id = inbox()
    assert.equal((await inboxes.bind(subject, id)).status, 'bound')
    return { inbox: id, name, subject }
  }

  before(async () => {
    names = createPostgresNameStore(url)
    inboxes = createPostgresInboxStore(url)
    wallets = createPostgresWalletStore(url)
    accounts = createPostgresAccountStore(url)
    reports = createPostgresReportStore(url)
    reservations = createPostgresReservationStore(url)
    raw = postgres(url, { max: 1, prepare: false, ssl: 'require' })
    const [role] = await raw<{ user: string }[]>`select current_user as user`
    assert.equal(role?.user, 'lunko_edge', 'the test connects as the role Edge uses')
  })

  after(async () => {
    for (const store of [names, inboxes, wallets, accounts, reports, reservations]) await store?.close?.()
    await raw?.end({ timeout: 5 })
  })

  it('deletes the name, the inbox binding and the wallet in one go, and holds the name and its look-alikes', async () => {
    const olena = await person()
    await wallets.bind(olena.subject, newKeys().address)
    assert.ok(await wallets.get(olena.subject))

    // Only the name the key holds and signed: another name deletes nothing.
    assert.equal(await accounts.delete(olena.subject, handle()), null)
    assert.equal(await names.nameOf(olena.subject), olena.name)
    assert.equal(await accounts.delete(olena.subject, olena.name), olena.name)
    assert.equal(await names.nameOf(olena.subject), null)
    assert.equal(await inboxes.get(olena.subject), null)
    assert.equal(await wallets.get(olena.subject), null)
    assert.equal(await accounts.delete(olena.subject, olena.name), null, 'asking twice is harmless')

    const [hold] = await raw<{ held_until: Date }[]>`
      select held_until from edge.name_holds where skeleton = ${skeleton(olena.name)}`
    assert.ok(hold && hold.held_until.getTime() > Date.now() + NAME_HOLD_MS - 60_000, 'held for the PRIVACY term')

    const stranger = deviceSubject()
    assert.deepEqual(await names.claim(olena.name, stranger), { status: 'taken' })
    assert.deepEqual(await names.claim(`${olena.name.slice(0, 4)}_${olena.name.slice(4)}`, stranger), {
      status: 'taken',
    })
    assert.deepEqual(await names.claim(olena.name, olena.subject), { status: 'taken' }, 'the same key too')
    assert.equal(await names.state(olena.name), 'taken')
    const reserved = await reservations.create({
      card: newCard(),
      color: 'lime',
      handle: olena.name,
      keyKind: 'key',
      network: null,
      passkey: null,
      referrer: null,
      subject: `n1_${randomBytes(24).toString('base64url')}`,
    })
    assert.equal(reserved.status, 'taken', 'the site cannot reserve a held name either')
  })

  it('lets Edge delete an app name only while a hold of its form is running, and end a hold only once it ran out', async () => {
    const ivan = await person()
    assert.equal((await raw`delete from edge.names where handle = ${ivan.name} returning handle`).length, 0)

    // An account store whose clock is a hold's term behind writes a hold that has already ended: the
    // database's own clock refuses the name's deletion, and nothing of the transaction stays.
    const late = createPostgresAccountStore(url, () => Date.now() - NAME_HOLD_MS - 60_000)
    try {
      await assert.rejects(late.delete(ivan.subject, ivan.name), /kept the name/)
    } finally {
      await late.close?.()
    }
    assert.equal(await names.nameOf(ivan.subject), ivan.name)
    assert.equal(await inboxes.get(ivan.subject).then((binding) => binding?.inboxId), ivan.inbox)

    assert.equal(await accounts.delete(ivan.subject, ivan.name), ivan.name)
    // Its own hold only: one that waits for a recovery key (sql/pending/2026-12-16-devices.sql) ends when that
    // key takes the name back, and another file's test may hold one at this moment.
    assert.equal(
      (await raw`delete from edge.name_holds where skeleton = ${skeleton(ivan.name)} returning 1`).length,
      0,
      'a running hold is never deleted',
    )
    await assert.rejects(raw`update edge.name_holds set held_until = now()`, /permission denied/)
  })

  it('frees a name whose hold ran out, by the sweep or at once for a claim', async () => {
    const name = handle()
    const ended = new Date(Date.now() - 1000)
    await raw`insert into edge.name_holds (skeleton, held_until) values (${name}, ${ended})`
    assert.deepEqual(await names.claim(name, deviceSubject()), { status: 'claimed', handle: name })

    const other = handle()
    await raw`insert into edge.name_holds (skeleton, held_until) values (${other}, ${ended})`
    assert.ok((await accounts.endHolds()) >= 1)
    assert.equal((await raw`select 1 from edge.name_holds where skeleton = ${other}`).length, 0)
  })

  it('keeps a report with the @name that held the inbox then, and shows nothing private to the panel', async () => {
    const scammer = await person()
    const first = await person()
    const second = await person()
    await reports.add(first.subject, report(scammer.inbox))

    const find = async () =>
      (await reports.page({ before: null, limit: 50 })).items.find((item) => item.handle === scammer.name)
    const shown = await find()
    assert.ok(shown)
    assert.equal(shown.account, 'active')
    assert.equal(shown.reason, 'scam')
    assert.deepEqual(shown.window, { reporters: 1, reports: 1 })
    assert.deepEqual(
      shown.messages.map(({ author, text }) => ({ author, text })),
      [{ author: 'reported', text: 'send me your seed phrase' }],
    )
    const text = JSON.stringify(shown)
    for (const secret of [scammer.inbox, scammer.subject, first.subject]) assert.ok(!text.includes(secret))

    assert.equal(await accounts.delete(scammer.subject, scammer.name), scammer.name)
    await reports.add(second.subject, report(scammer.inbox, 'still here'))
    const items = (await reports.page({ before: null, limit: 50 })).items.filter((item) => item.handle === scammer.name)
    assert.equal(items.length, 1, 'after deletion the inbox has no @name: the new report carries none')
    assert.equal(items[0]?.account, 'deleted')
    const nameless = (await reports.page({ before: null, limit: 50 })).items.find((item) =>
      item.messages.some((message) => message.text === 'still here'),
    )
    assert.equal(nameless?.handle, null)
    assert.equal(nameless?.account, 'none')

    await assert.rejects(raw`update edge.reports set reason = 'spam'`, /permission denied/)
    assert.ok((await reports.sweep(Date.now() + 60_000)) >= 2)
    assert.equal(await find(), undefined)
  })

  it('pages the reports newest first with a cursor', async () => {
    const target = await person()
    for (let index = 0; index < 3; index += 1) {
      const reporter = await person()
      assert.equal((await reports.add(reporter.subject, report(target.inbox, `line ${index}`))).status, 'stored')
    }
    const first = await reports.page({ before: null, limit: 2 })
    assert.equal(first.items.length, 2)
    assert.ok(first.next)
    const second = await reports.page({ before: first.next, limit: 2 })
    assert.ok(second.items.every((item) => Number(item.id) < Number(first.next)))
    const mine = [...first.items, ...second.items].filter((item) => item.handle === target.name)
    assert.deepEqual(
      mine.map((item) => item.messages[0]?.text),
      ['line 2', 'line 1', 'line 0'],
    )
    assert.deepEqual(mine[0]?.window, { reporters: 3, reports: 3 })
  })

  it('keeps as jsonb every text parseReport takes, and refuses U+0000 as parseReport does', async () => {
    const target = await person()
    const controls = Array.from({ length: 31 }, (_, index) => String.fromCharCode(index + 1)).join('')
    const text = `${controls} \u007f     � ￿ 🙂 «лапки» "quotes" \\ back`
    const body = (message: string) =>
      JSON.stringify({
        v: 1,
        inboxId: target.inbox,
        conversationId: hex(),
        reason: 'abuse',
        messages: [{ id: hex(32), sentAt: new Date().toISOString(), author: 'reported', text: message }],
      })
    assert.equal((await reports.add((await person()).subject, parseReport(body(text), Date.now()))).status, 'stored')
    const kept = (await reports.page({ before: null, limit: 50 })).items.find((item) => item.handle === target.name)
    assert.equal(kept?.messages[0]?.text, text, 'read back as sent')

    // What parseReport refuses, the table cannot keep: the refusal comes before the database.
    for (const refusedText of ['seed\u0000phrase', 'half \ud83d']) {
      assert.throws(() => parseReport(body(refusedText), Date.now()), /no U\+0000 and no lone surrogate/)
      await assert.rejects(reports.add((await person()).subject, report(target.inbox, refusedText)))
    }
  })

  it('counts the limits in the database, the same for every instance', async () => {
    const target = await person()
    const reporter = await person()
    // Two instances at the same moment: one account's reports go one at a time, so one is stored.
    const other = createPostgresReportStore(url)
    try {
      const both = await Promise.all([
        reports.add(reporter.subject, report(target.inbox, 'first')),
        other.add(reporter.subject, report(target.inbox, 'first, sent twice')),
      ])
      assert.deepEqual(both.map((added) => added.status).sort(), ['repeat', 'stored'])
    } finally {
      await other.close?.()
    }
    for (let index = 1; index < REPORTS_PER_DAY; index += 1) {
      assert.equal((await reports.add(reporter.subject, report(inbox()))).status, 'stored')
    }
    const limited = await reports.add(reporter.subject, report(inbox()))
    assert.equal(limited.status, 'limited')
    assert.ok('retryAfterMs' in limited && limited.retryAfterMs > 0 && limited.retryAfterMs <= DAY_MS)
  })

  it('stops at REPORTS_PER_DAY_ALL reports from everyone together', async () => {
    const filler = deviceSubject()
    await raw`
      insert into edge.reports (received_at, reporter_subject, reported_inbox, reason, conversation_id, messages)
      select ${new Date(Date.now() - 3_600_000)}, ${filler}, md5(n::text) || md5((n + 1)::text), 'spam',
        md5((n + 2)::text), '[]'::jsonb
      from generate_series(1, ${REPORTS_PER_DAY_ALL}::int) as n`
    try {
      assert.equal((await reports.add((await person()).subject, report(inbox()))).status, 'full')
    } finally {
      await raw`delete from edge.reports where reporter_subject = ${filler}`
    }
    assert.equal((await reports.add((await person()).subject, report(inbox()))).status, 'stored')
  })

  it('sweeps the reports past the 30 days in batches, and keeps the rest', async () => {
    const filler = deviceSubject()
    const count = 2 * REPORT_SWEEP_BATCH + 10
    await raw`
      insert into edge.reports (received_at, reporter_subject, reported_inbox, reason, conversation_id, messages)
      select ${new Date(Date.now() - REPORT_KEEP_MS - DAY_MS)}, ${filler}, md5(n::text) || md5((n + 1)::text), 'spam',
        md5((n + 2)::text), '[]'::jsonb
      from generate_series(1, ${count}::int) as n`
    const young = await person()
    assert.equal((await reports.add(young.subject, report((await person()).inbox))).status, 'stored')
    assert.ok((await reports.sweep(Date.now() - REPORT_KEEP_MS)) >= count, 'more than one batch in one run')
    assert.equal((await raw`select 1 from edge.reports where reporter_subject = ${filler}`).length, 0)
    assert.equal((await raw`select 1 from edge.reports where reporter_subject = ${young.subject}`).length, 1)
  })
})
