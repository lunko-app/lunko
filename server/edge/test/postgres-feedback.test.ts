// The feedback counters against a real database: the table and the policies of
// sql/2026-12-10-feedback-counters.sql. Runs only when EDGE_TEST_DATABASE_URL points at a local database
// with every migration applied, as the `lunko_edge` role; never against a live one.

import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { after, before, describe, it } from 'node:test'

import postgres from 'postgres'

import {
  createPostgresFeedbackStore,
  dayOf,
  FEEDBACK_ALL,
  FEEDBACK_BYTES_PER_DAY_ALL,
  FEEDBACK_PER_DAY,
  FEEDBACK_PER_DAY_ALL,
  feedbackCounter,
  type FeedbackStore,
} from '../src/feedback.ts'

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

const DAY_MS = 86_400_000
const counter = () => feedbackCounter(randomBytes(32), `k1_${randomBytes(24).toString('base64url')}`)

describe('Postgres: feedback counters', { skip }, () => {
  // Each test runs on days of its own, years ahead and picked at random for each run, so the counters of
  // one test or one run never meet another's (Edge may not delete a day that is not over).
  const clock = { now: Date.parse('2031-01-01T10:00:00Z') + (randomBytes(2).readUInt16BE(0) % 20_000) * DAY_MS }
  let store: FeedbackStore
  let raw: postgres.Sql

  const rowsOf = async (day: string) =>
    (
      await raw<{ counter: string; sends: number; bytes: string }[]>`
        select counter, sends, bytes::text as bytes from edge.feedback_counts where day = ${day}::date order by counter`
    ).map((row) => ({ ...row }))

  before(async () => {
    store = createPostgresFeedbackStore(url, () => clock.now)
    raw = postgres(url, { max: 1, prepare: false, ssl: 'require' })
    const [role] = await raw<{ user: string }[]>`select current_user as user`
    assert.equal(role?.user, 'lunko_edge', 'the test connects as the role Edge uses')
  })

  after(async () => {
    await store?.close?.()
    await raw?.end({ timeout: 5 })
  })

  it('counts one account and everyone, refuses the sixth of the day, and gives one back', async () => {
    clock.now += 10 * DAY_MS
    const day = dayOf(clock.now)
    const mine = counter()
    for (let i = 0; i < FEEDBACK_PER_DAY; i += 1)
      assert.deepEqual(await store.take(mine, 1000), { day, status: 'taken' })
    const over = await store.take(mine, 1000)
    assert.equal(over.status, 'limited')
    assert.deepEqual(await rowsOf(day), [
      { bytes: String(FEEDBACK_PER_DAY * 1000), counter: FEEDBACK_ALL, sends: FEEDBACK_PER_DAY },
      { bytes: String(FEEDBACK_PER_DAY * 1000), counter: mine, sends: FEEDBACK_PER_DAY },
    ])
    await store.giveBack(mine, 1000, day)
    assert.equal((await store.take(mine, 1000)).status, 'taken', 'the given-back one may go again')
    // What was never taken is never given back: everyone's count stays.
    await store.giveBack(counter(), 5000, day)
    assert.equal((await rowsOf(day)).find((row) => row.counter === FEEDBACK_ALL)?.sends, FEEDBACK_PER_DAY)
  })

  it('lets five of one account through one at a time when they come at once', async () => {
    clock.now += 10 * DAY_MS
    const mine = counter()
    const answers = await Promise.all(Array.from({ length: 8 }, () => store.take(mine, 10)))
    assert.equal(answers.filter((answer) => answer.status === 'taken').length, FEEDBACK_PER_DAY)
    assert.equal(answers.filter((answer) => answer.status === 'limited').length, 8 - FEEDBACK_PER_DAY)
  })

  it('stops everyone’s day at its count and its bytes, and the next day starts over', async () => {
    clock.now += 10 * DAY_MS
    const day = dayOf(clock.now)
    for (let i = 0; i < FEEDBACK_PER_DAY_ALL; i += 1) assert.equal((await store.take(counter(), 1)).status, 'taken')
    assert.equal((await store.take(counter(), 1)).status, 'full')
    assert.equal((await rowsOf(day)).find((row) => row.counter === FEEDBACK_ALL)?.sends, FEEDBACK_PER_DAY_ALL)
    clock.now += DAY_MS
    assert.equal((await store.take(counter(), FEEDBACK_BYTES_PER_DAY_ALL - 10)).status, 'taken')
    assert.equal((await store.take(counter(), 11)).status, 'full')
    assert.equal((await store.take(counter(), 10)).status, 'taken')
  })

  it('takes only keyed counters, and the sweep deletes only days that are over', async () => {
    await assert.rejects(
      raw`insert into edge.feedback_counts (day, counter, sends, bytes) values (current_date, ${'k1_' + 'a'.repeat(32)}, 1, 1)`,
      /check constraint/,
      'a key subject is not a counter',
    )
    const today = dayOf(Date.now())
    const mine = counter()
    await raw`insert into edge.feedback_counts (day, counter, sends, bytes) values (${today}::date, ${mine}, 1, 1)`
    const yesterday = dayOf(Date.now() - DAY_MS)
    const old = counter()
    await raw`insert into edge.feedback_counts (day, counter, sends, bytes) values (${yesterday}::date, ${old}, 1, 1)`
    // The policy lets Edge delete only the days before today, by the database's clock.
    const none = await raw`delete from edge.feedback_counts where counter = ${mine} returning 1`
    assert.equal(none.length, 0, 'today’s counter stays')
    assert.ok((await store.sweep(today)) >= 1)
    assert.equal((await raw`select 1 from edge.feedback_counts where counter = ${old}`).length, 0)
    assert.equal((await raw`select 1 from edge.feedback_counts where counter = ${mine}`).length, 1)
  })
})
