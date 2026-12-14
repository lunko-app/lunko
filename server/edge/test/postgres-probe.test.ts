// The watcher's marks against a real database: `edge.spent_proofs`, shared with spent challenges. Runs
// only when EDGE_TEST_DATABASE_URL points at a local database (127.0.0.1, localhost or ::1) with the
// Edge migrations applied, as the `lunko_edge` role; never against a live one.

import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { after, before, describe, it } from 'node:test'

import { createPostgresProbeMarks, probeMarkIds, readProbeStatus, runProbe, type ProbeMarks } from '../src/probe.ts'
import { createPostgresReservationStore, SPENT_GRACE_MS, type ReservationStore } from '../src/reservations.ts'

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

/** A fresh id of the same form as a mark or a spent proof, so that runs never collide. */
const id = () => randomBytes(32).toString('hex')
const MINUTE = 60_000

describe('Postgres watcher marks', { skip }, () => {
  let clock = Date.now()
  let marks: ProbeMarks
  let proofs: ReservationStore

  before(() => {
    marks = createPostgresProbeMarks(url, () => clock)
    proofs = createPostgresReservationStore(url, () => clock)
  })

  after(async () => {
    await marks?.close?.()
    await proofs?.close?.()
  })

  it('adds a mark once and takes it away once', async () => {
    const mark = id()
    assert.equal(await marks.add(mark, clock + MINUTE), true)
    assert.equal(await marks.add(mark, clock + MINUTE), false, 'a mark that is there is not added again')
    assert.equal(await marks.remove(mark), true)
    assert.equal(await marks.remove(mark), false, 'a mark that is gone is not taken again')
  })

  it('reads only the marks asked for that have not expired, with their expiry', async () => {
    const live = id()
    const soon = id()
    const other = id()
    const expiresAt = clock + 10 * MINUTE
    await marks.add(live, expiresAt)
    await marks.add(soon, clock + MINUTE)
    await marks.add(other, expiresAt)
    const found = await marks.read([live, soon, id()])
    assert.deepEqual([...found.keys()].sort(), [live, soon].sort())
    assert.equal(found.get(live), expiresAt, 'the expiry comes back to the millisecond')
    clock += 2 * MINUTE
    assert.deepEqual([...(await marks.read([live, soon])).keys()], [live], 'an expired mark is not read')
    assert.equal((await marks.read([])).size, 0)
  })

  it('adds an expired mark again, with its new expiry', async () => {
    const mark = id()
    assert.equal(await marks.add(mark, clock + MINUTE), true)
    clock += 2 * MINUTE
    assert.equal(await marks.add(mark, clock + 5 * MINUTE), true)
    assert.equal((await marks.read([mark])).get(mark), clock + 5 * MINUTE)
  })

  it('keeps all of a transaction, or none of it when it throws', async () => {
    const kept = id()
    const gone = id()
    const added = id()
    await marks.add(kept, clock + MINUTE)
    await marks.add(gone, clock + MINUTE)
    await assert.rejects(
      marks.transaction(async (tx) => {
        assert.equal(await tx.remove(gone), true)
        assert.equal(await tx.add(added, clock + MINUTE), true)
        assert.equal((await tx.read([gone, added])).has(added), true, 'the transaction sees its own changes')
        throw new Error('cut')
      }),
      /cut/,
    )
    assert.deepEqual([...(await marks.read([kept, gone, added])).keys()].sort(), [kept, gone].sort())
    await marks.transaction(async (tx) => {
      await tx.remove(gone)
      await tx.add(added, clock + MINUTE)
    })
    assert.deepEqual([...(await marks.read([kept, gone, added])).keys()].sort(), [kept, added].sort())
  })

  it('takes a mark away only while it has the expiry read, or only once it lapsed', async () => {
    const mark = id()
    const expiresAt = clock + MINUTE
    await marks.add(mark, expiresAt)
    assert.equal(await marks.remove(mark, expiresAt + 1), false, 'another expiry: kept')
    assert.equal(await marks.remove(mark, 'lapsed'), false, 'not lapsed yet: kept')
    assert.equal(await marks.remove(mark, expiresAt), true)
    await marks.add(mark, clock + MINUTE)
    clock += 2 * MINUTE
    assert.equal(await marks.remove(mark, 'lapsed'), true, 'a lapsed mark is taken away')
    assert.equal(await marks.remove(mark, 'lapsed'), false)
  })

  it('lets one of two runs that read the same owed mark take it, while the other holds it and after it is kept', async () => {
    const mark = id()
    const owed = clock + MINUTE
    const claimed = clock + 2 * MINUTE
    await marks.add(mark, owed)
    let taken: () => void = () => undefined
    const takenByFirst = new Promise<void>((resolve) => {
      taken = resolve
    })
    const first = marks.transaction(async (tx) => {
      assert.equal(await tx.remove(mark, owed), true)
      await tx.add(mark, claimed)
      taken()
      await new Promise((resolve) => setTimeout(resolve, 200))
    })
    await takenByFirst
    // The second waits for the first run's lock, then finds the mark it read gone.
    const second = marks.transaction((tx) => tx.remove(mark, owed))
    await first
    assert.equal(await second, false)
    // A third that read it before the first run started, and tries only now: the mark is the first run's.
    assert.equal(await marks.transaction((tx) => tx.remove(mark, owed)), false)
    assert.equal((await marks.read([mark])).get(mark), claimed)
  })

  it('lives beside spent proofs: neither takes the other away, and the sweep in spend() keeps live marks', async () => {
    const proof = id()
    const mark = id()
    const old = id()
    assert.equal(await proofs.spend(proof, clock + 10 * MINUTE), true)
    assert.equal(await marks.add(mark, clock + 10 * MINUTE), true)
    assert.equal(await marks.add(old, clock + MINUTE), true)
    assert.equal(await marks.remove(id()), false)
    assert.equal(await proofs.spend(proof, clock + 10 * MINUTE), false, 'the proof is still spent')
    // Past the old mark's expiry and the grace, a spend sweeps expired rows: the old mark goes, not the rest.
    clock += MINUTE + SPENT_GRACE_MS + 1000
    assert.equal(await proofs.spend(id(), clock + MINUTE), true, 'a sweep runs')
    assert.equal(await proofs.spend(proof, clock + 10 * MINUTE), false, 'the proof is still spent')
    assert.deepEqual([...(await marks.read([mark, old])).keys()], [mark])
    assert.equal(await marks.add(old, clock + MINUTE), true, 'the swept mark can be set again')
  })

  it('runs the watcher on these marks: one start message, then quiet, and a failing provider in the status', async () => {
    const ids = probeMarkIds(randomBytes(32), `test-${id().slice(0, 8)}`)
    const sent: string[] = []
    const logs: string[] = []
    const ok = async () => undefined
    const run = (failing = false) =>
      runProbe({
        reads: {
          rpc: ok,
          market: failing
            ? async () => {
                throw new Error('down')
              }
            : ok,
          swap: ok,
        },
        marks,
        ids,
        version: '9.9.9',
        now: () => clock,
        send: async (text) => {
          sent.push(text)
          return 'sent'
        },
        log: (line) => logs.push(line),
        sleep: async () => undefined,
      })
    const first = await run()
    assert.equal(first.state, 'postgres')
    assert.equal(first.first, true)
    assert.equal(first.alert, 'sent')
    clock += 10 * MINUTE
    const again = await run()
    assert.deepEqual([again.state, again.first, again.alert, again.changed.length], ['postgres', false, 'none', 0])
    clock += 10 * MINUTE
    const down = await run(true)
    assert.deepEqual(down.changed, [{ target: 'market', to: 'failing' }])
    const status = await readProbeStatus(marks, ids)
    assert.equal(status.status, 'failing')
    assert.equal(status.checkedAt, new Date(clock).toISOString())
    assert.deepEqual(status.failing, [{ target: 'market', since: new Date(clock).toISOString() }])
    assert.equal(sent.length, 2)
    assert.ok(!logs.some((line) => line.startsWith('probe marks failed')), logs.join('\n'))
  })
})
