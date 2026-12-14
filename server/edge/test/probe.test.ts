import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { describe, it } from 'node:test'

import { createEdgeApp } from '../src/app.ts'
import { loadConfig, type EdgeConfig } from '../src/config.ts'
import { UpstreamError } from '../src/http.ts'
import {
  DOWN_MARK_MS,
  DOWN_REMIND_MS,
  MemoryProbeMarks,
  PROBE_BUDGET,
  PROBE_RUN_MS,
  probeMarkIds,
  probeWorstCaseMs,
  readProbeStatus,
  runProbe,
  STORE_ALERT_EVERY_MS,
  type ProbeDeps,
  type ProbeMarkOps,
  type ProbeMarks,
  type ProbeReads,
  type ProbeStoreAlerts,
} from '../src/probe.ts'
import { CG_KEY, DFLOW_KEY, EQUITIES } from './fake-providers.ts'
import { REPORT_ENV, REPORT_HEADERS } from './health-report.ts'

// The watcher reads each provider once a run and tells the operator only what changed.

const START = Date.parse('2026-12-14T10:00:00.000Z')
const SECRET = Buffer.alloc(32, 5)
const BOT_TOKEN = `7000000002:${'B'.repeat(35)}`
const OK = async () => undefined
const FAIL = (status: number) => async () => {
  throw new UpstreamError(status)
}

/** Marks that cannot be reached at all. */
const BROKEN: ProbeMarks = {
  kind: 'postgres',
  add: async () => {
    throw new Error('database down')
  },
  remove: async () => {
    throw new Error('database down')
  },
  read: async () => {
    throw new Error('database down')
  },
  transaction: async () => {
    throw new Error('database down')
  },
}

/** Memory marks whose transaction fails at one call: the `add` of `id`, the next `times` times. */
function failingAt(marks: MemoryProbeMarks, id: string, times = 1): ProbeMarks {
  let left = times
  return {
    kind: 'memory',
    add: (mark, expiresAt) => marks.add(mark, expiresAt),
    remove: (mark, only) => marks.remove(mark, only),
    read: (ids) => marks.read(ids),
    transaction: (work) =>
      marks.transaction((tx) => {
        const ops: ProbeMarkOps = {
          ...tx,
          add: async (mark, expiresAt) => {
            if (mark === id && left > 0) {
              left -= 1
              throw new Error('connection lost')
            }
            return tx.add(mark, expiresAt)
          },
        }
        return work(ops)
      }),
  }
}

function harness(version = '9.9.9') {
  const clock = { now: START }
  const now = () => clock.now
  const marks = new MemoryProbeMarks(now)
  const sent: string[] = []
  const logs: string[] = []
  const reads: ProbeReads = { rpc: OK, market: OK, swap: OK }
  let answer: 'sent' | 'unsure' | 'not_sent' = 'sent'
  const deps = (over: Partial<ProbeDeps> = {}): ProbeDeps => ({
    reads,
    marks,
    ids: probeMarkIds(SECRET, version),
    version,
    now,
    send: async (text) => {
      sent.push(text)
      return answer
    },
    log: (line) => logs.push(line),
    sleep: async () => undefined,
    ...over,
  })
  return {
    clock,
    marks,
    sent,
    logs,
    reads,
    run: (over?: Partial<ProbeDeps>) => runProbe(deps(over)),
    answer: (next: typeof answer) => {
      answer = next
    },
    ids: probeMarkIds(SECRET, version),
  }
}

describe('Lunko Edge · watcher', () => {
  it('says once that it watches, per version, and nothing more while all works', async () => {
    const h = harness()
    const first = await h.run()
    assert.equal(first.first, true)
    assert.equal(first.alert, 'sent')
    assert.equal(h.sent.length, 1)
    assert.match(h.sent[0] ?? '', /^Lunko Edge 9\.9\.9: сторож перевіряє постачальників\./)
    assert.match(h.sent[0] ?? '', /✅ Solana mainnet \(Helius\)/)
    for (let i = 0; i < 5; i += 1) {
      h.clock.now += 600_000
      const again = await h.run()
      assert.equal(again.first, false)
      assert.equal(again.alert, 'none')
    }
    assert.equal(h.sent.length, 1, 'no message while nothing changes')
    assert.match(h.logs.at(-1) ?? '', /^probe rpc=ok market=ok swap=ok changed=0 first=0 alert=none state=memory$/)
  })

  it('alerts when a provider starts failing and when it recovers, once each', async () => {
    const h = harness()
    await h.run()
    h.reads.rpc = FAIL(429)
    h.clock.now += 600_000
    const down = await h.run()
    assert.deepEqual(down.changed, [{ target: 'rpc', to: 'failing' }])
    assert.deepEqual(down.failing, ['rpc'])
    assert.equal(down.checks.rpc.tries, 2, 'one more try before it counts')
    assert.equal(down.checks.rpc.detail, 'http_429')
    assert.match(
      h.sent.at(-1) ?? '',
      /⚠️ Solana mainnet \(Helius\) не працює: відмовляє: ліміт запитів або кредити вичерпано\./,
    )
    for (let i = 0; i < 3; i += 1) {
      h.clock.now += 600_000
      assert.equal((await h.run()).alert, 'none', 'still failing: no repeat')
    }
    assert.equal(h.sent.length, 2)
    const status = await readProbeStatus(h.marks, h.ids)
    assert.equal(status.status, 'failing')
    assert.deepEqual(status.failing, [{ target: 'rpc', since: new Date(START + 600_000).toISOString() }])
    h.reads.rpc = OK
    h.clock.now += 600_000
    const answering = await h.run()
    assert.deepEqual(answering.changed, [], 'one good run is not a recovery yet')
    assert.deepEqual(answering.failing, ['rpc'])
    assert.deepEqual(answering.recovering, ['rpc'])
    assert.equal(answering.alert, 'none')
    assert.equal((await readProbeStatus(h.marks, h.ids)).status, 'failing')
    h.clock.now += 600_000
    const up = await h.run()
    assert.deepEqual(up.changed, [{ target: 'rpc', to: 'ok' }])
    assert.deepEqual(up.recovering, [])
    assert.match(h.sent.at(-1) ?? '', /✅ Solana mainnet \(Helius\) знову працює\./)
    assert.equal(h.sent.length, 3)
    assert.equal((await readProbeStatus(h.marks, h.ids)).status, 'ok')
  })

  it('tells a provider that fails every other run once, and its recovery only after two good runs', async () => {
    const h = harness()
    await h.run()
    for (let i = 0; i < 6; i += 1) {
      h.reads.swap = i % 2 === 0 ? FAIL(503) : OK
      h.clock.now += 600_000
      await h.run()
    }
    assert.equal(h.sent.length, 2, 'the start, then one failure: no message per flip')
    assert.match(h.sent[1] ?? '', /Обмін і акції \(DFlow\) не працює/)
    assert.equal((await readProbeStatus(h.marks, h.ids)).status, 'failing')
    h.clock.now += 600_000
    const back = await h.run()
    assert.deepEqual(back.changed, [{ target: 'swap', to: 'ok' }], 'the second good run in a row')
    assert.equal(h.sent.length, 3)
  })

  it('counts two runs only when one is over before the other: overlapping good runs are one', async () => {
    const h = harness()
    await h.run()
    h.reads.market = FAIL(500)
    h.clock.now += 600_000
    await h.run()
    h.reads.market = OK
    h.clock.now += 600_000
    await h.run()
    h.clock.now += PROBE_RUN_MS - 1_000
    const tooSoon = await h.run()
    assert.deepEqual(tooSoon.changed, [], 'a run still within the first one is not a second good run')
    assert.deepEqual(tooSoon.recovering, ['market'])
    h.clock.now += 2_000
    assert.deepEqual((await h.run()).changed, [{ target: 'market', to: 'ok' }])
  })

  it('forgets a provider switched off on this Edge without a message', async () => {
    const h = harness()
    await h.run()
    h.reads.swap = FAIL(503)
    h.answer('not_sent')
    h.clock.now += 600_000
    await h.run()
    assert.equal((await readProbeStatus(h.marks, h.ids)).status, 'failing')
    h.answer('sent')
    const sentBefore = h.sent.length
    h.clock.now += 600_000
    const off = await h.run({ reads: { rpc: OK, market: OK, swap: null } })
    assert.deepEqual(off.changed, [])
    assert.deepEqual(off.told, [], 'its owed failure is dropped, not told')
    assert.equal(off.alert, 'none')
    assert.equal(h.sent.length, sentBefore)
    assert.equal((await readProbeStatus(h.marks, h.ids)).status, 'ok')
    const all = [h.ids.down.swap, h.ids.recovering.swap, h.ids.retell.swap.failing, h.ids.retell.swap.ok]
    assert.equal((await h.marks.read(all)).size, 0)
  })

  it("takes a person's recent good answer as the market check", async () => {
    const h = harness()
    const run = await h.run({ reads: { rpc: OK, market: async () => 'seen', swap: OK } })
    assert.deepEqual(run.checks.market, { ok: true, tries: 0, ms: 0, detail: 'seen' })
    assert.match(h.logs.at(-1) ?? '', /^probe rpc=ok market=seen swap=ok /)
  })

  it('lets a single blip pass: the second try works, so nothing is said', async () => {
    const h = harness()
    await h.run()
    let calls = 0
    h.reads.market = async () => {
      calls += 1
      if (calls === 1) throw new UpstreamError(503)
    }
    h.clock.now += 600_000
    const run = await h.run()
    assert.equal(run.checks.market.ok, true)
    assert.equal(run.checks.market.tries, 2)
    assert.equal(run.alert, 'none')
    assert.equal(h.sent.length, 1)
  })

  it('says it again on the next run when Telegram surely did not take it', async () => {
    const h = harness()
    await h.run()
    h.reads.swap = FAIL(500)
    h.answer('not_sent')
    h.clock.now += 600_000
    const refused = await h.run()
    assert.equal(refused.alert, 'not_sent')
    assert.deepEqual(refused.changed, [{ target: 'swap', to: 'failing' }])
    h.answer('sent')
    h.clock.now += 600_000
    const retold = await h.run()
    assert.deepEqual(retold.changed, [], 'the failure was recorded when it was seen')
    assert.deepEqual(retold.told, [{ target: 'swap', to: 'failing' }])
    assert.equal(retold.alert, 'sent')
    assert.match(h.sent.at(-1) ?? '', /Обмін і акції \(DFlow\) не працює: збій на боці постачальника/)
    h.clock.now += 600_000
    assert.equal((await h.run()).alert, 'none', 'once told, it is owed no more')
    // `unsure` may not have reached the chat: it is said again, at worst once more.
    h.reads.swap = OK
    h.answer('unsure')
    h.clock.now += 600_000
    await h.run()
    h.clock.now += 600_000
    const unsure = await h.run()
    assert.equal(unsure.alert, 'unsure')
    assert.deepEqual(unsure.changed, [{ target: 'swap', to: 'ok' }])
    h.answer('sent')
    h.clock.now += 600_000
    const repeated = await h.run()
    assert.deepEqual(repeated.told, [{ target: 'swap', to: 'ok' }])
    assert.equal(repeated.alert, 'sent')
    h.clock.now += 600_000
    assert.equal((await h.run()).alert, 'none')
  })

  it('says the start again when Telegram answered unsure', async () => {
    const h = harness()
    h.answer('unsure')
    assert.equal((await h.run()).first, true)
    h.answer('sent')
    h.clock.now += 600_000
    const again = await h.run()
    assert.equal(again.first, true)
    assert.equal(again.alert, 'sent')
    h.clock.now += 600_000
    assert.equal((await h.run()).first, false)
  })

  it('keeps a change owed from its transaction on: a run cut off after it, or one that cannot cross it out, costs a repeat', async () => {
    const h = harness()
    await h.run()
    // The message never comes back: past the limit the answer is unsure, and the change stays owed.
    h.reads.rpc = FAIL(503)
    h.clock.now += 600_000
    const hung = await h.run({ send: () => new Promise(() => undefined), budget: { sendMs: 20 } })
    assert.equal(hung.alert, 'unsure')
    assert.deepEqual(hung.changed, [{ target: 'rpc', to: 'failing' }])
    h.clock.now += 600_000
    const retold = await h.run()
    assert.deepEqual(retold.told, [{ target: 'rpc', to: 'failing' }])
    assert.equal(retold.alert, 'sent')
    // Told, but crossing it out fails: said once more by the next run, then no more.
    h.reads.rpc = OK
    h.clock.now += 600_000
    await h.run()
    h.clock.now += 600_000
    const cannotClear: ProbeMarks = {
      kind: 'memory',
      add: (id, expiresAt) => h.marks.add(id, expiresAt),
      remove: async () => {
        throw new Error('connection lost')
      },
      read: (ids) => h.marks.read(ids),
      transaction: (work) => h.marks.transaction(work),
    }
    const told = await h.run({ marks: cannotClear })
    assert.equal(told.alert, 'sent')
    assert.deepEqual(told.changed, [{ target: 'rpc', to: 'ok' }])
    assert.ok(h.logs.some((line) => line === 'probe retell marks failed Error'))
    h.clock.now += 600_000
    assert.deepEqual((await h.run()).told, [{ target: 'rpc', to: 'ok' }])
    h.clock.now += 600_000
    assert.equal((await h.run()).alert, 'none')
  })

  it('leaves a message another run still owes to that run', async () => {
    const h = harness()
    await h.run()
    h.reads.market = FAIL(429)
    h.clock.now += 600_000
    let release: (answer: 'sent') => void = () => undefined
    let called: () => void = () => undefined
    const sending = new Promise<void>((resolve) => {
      called = resolve
    })
    const slow = h.run({
      send: (text) => {
        h.sent.push(text)
        called()
        return new Promise((resolve) => {
          release = resolve
        })
      },
    })
    await sending
    h.clock.now += 5_000
    const meanwhile = await h.run()
    assert.deepEqual(meanwhile.told, [], 'the slow run will cross it out itself')
    assert.equal(meanwhile.alert, 'none')
    release('sent')
    assert.equal((await slow).alert, 'sent')
    h.clock.now += 600_000
    assert.equal((await h.run()).alert, 'none')
    assert.equal(h.sent.length, 2)
  })

  it("fits the function's limit even when the database and Telegram never answer", async () => {
    assert.ok(probeWorstCaseMs() < PROBE_RUN_MS, `${probeWorstCaseMs()} ms`)
    assert.ok(probeWorstCaseMs(PROBE_BUDGET) <= PROBE_RUN_MS - 2_000, 'two seconds to spare for the answer')
    const h = harness()
    const hanging: ProbeMarks = {
      kind: 'postgres',
      add: () => new Promise(() => undefined),
      remove: () => new Promise(() => undefined),
      read: () => new Promise(() => undefined),
      transaction: () => new Promise(() => undefined),
    }
    const started = Date.now()
    const run = await h.run({ marks: hanging, budget: { marksMs: 30, sendMs: 30 } })
    assert.ok(Date.now() - started < 1_000)
    assert.equal(run.state, 'unavailable')
    assert.ok(h.logs.includes('probe marks failed timeout'))
  })

  it('keeps the status to what it saw while the bot refuses: failing stays failing, a recovery stays ok', async () => {
    const h = harness()
    await h.run()
    h.answer('not_sent')
    h.reads.market = FAIL(503)
    for (let i = 0; i < 3; i += 1) {
      h.clock.now += 600_000
      const run = await h.run()
      assert.equal(run.alert, 'not_sent', 'the owed message is tried on every run')
      assert.deepEqual(run.told, [{ target: 'market', to: 'failing' }])
      assert.equal((await readProbeStatus(h.marks, h.ids)).status, 'failing')
    }
    h.reads.market = OK
    h.clock.now += 600_000
    const answering = await h.run()
    assert.deepEqual(answering.told, [], 'on its first good run the owed failure waits')
    assert.equal(answering.alert, 'none')
    assert.equal((await readProbeStatus(h.marks, h.ids)).status, 'failing')
    for (let i = 0; i < 3; i += 1) {
      h.clock.now += 600_000
      const run = await h.run()
      assert.equal(run.alert, 'not_sent')
      assert.deepEqual(run.told, [{ target: 'market', to: 'ok' }], 'the recovery overtakes the untold failure')
      assert.equal((await readProbeStatus(h.marks, h.ids)).status, 'ok')
    }
    h.answer('sent')
    h.clock.now += 600_000
    const told = await h.run()
    assert.deepEqual(told.told, [{ target: 'market', to: 'ok' }])
    assert.match(h.sent.at(-1) ?? '', /✅ Ринкові дані \(CoinGecko\) знову працює\./)
    assert.ok(!/не працює/.test(h.sent.at(-1) ?? ''))
    h.clock.now += 600_000
    assert.equal((await h.run()).alert, 'none')
  })

  it('records all of a run or none of it, and still tells a change it saw before the marks failed', async () => {
    const h = harness()
    await h.run()
    h.reads.rpc = FAIL(500)
    h.clock.now += 600_000
    const cut = await h.run({ marks: failingAt(h.marks, h.ids.lastRun) })
    assert.equal(cut.state, 'unavailable')
    assert.deepEqual(cut.changed, [{ target: 'rpc', to: 'failing' }])
    assert.equal(cut.alert, 'sent', 'a repeat costs less than a miss')
    assert.match(h.sent.at(-1) ?? '', /не може прочитати чи записати свій стан/)
    assert.match(h.sent.at(-1) ?? '', /⚠️ Solana mainnet \(Helius\) — збій на боці постачальника/)
    const status = await readProbeStatus(h.marks, h.ids)
    assert.deepEqual(status.failing, [], 'the failing mark went back with the rest of the run')
    assert.equal(status.checkedAt, new Date(START).toISOString(), 'the last run is the one before')
    h.clock.now += 600_000
    const next = await h.run()
    assert.equal(next.state, 'memory')
    assert.deepEqual(next.changed, [{ target: 'rpc', to: 'failing' }], 'the next run sees the change again')
    assert.equal(next.alert, 'sent')
    assert.equal((await readProbeStatus(h.marks, h.ids)).status, 'failing')
  })

  it('reminds of a provider that fails for a week and renews its mark, so one good run never ends it', async () => {
    const h = harness()
    await h.run()
    h.reads.rpc = FAIL(402)
    h.clock.now += 600_000
    await h.run()
    const since = h.clock.now
    h.clock.now = since + DOWN_REMIND_MS - 600_000
    assert.equal((await h.run()).alert, 'none', 'within the week: no reminder')
    h.clock.now = since + DOWN_REMIND_MS
    const reminded = await h.run()
    assert.deepEqual(reminded.changed, [{ target: 'rpc', to: 'failing' }])
    assert.match(h.sent.at(-1) ?? '', /Solana mainnet \(Helius\) не працює/)
    const renewed = await readProbeStatus(h.marks, h.ids)
    assert.deepEqual(renewed.failing, [{ target: 'rpc', since: new Date(h.clock.now).toISOString() }])
    // Past the old week a good run is a first good run, not a recovery.
    h.reads.rpc = OK
    h.clock.now = since + DOWN_MARK_MS + 600_000
    const answering = await h.run()
    assert.deepEqual(answering.changed, [])
    assert.deepEqual(answering.recovering, ['rpc'])
    h.clock.now += 600_000
    assert.deepEqual((await h.run()).changed, [{ target: 'rpc', to: 'ok' }])
    assert.equal(h.sent.length, 4)
  })

  it('needs two good runs even after a failing mark lapsed with no run to renew it', async () => {
    const h = harness()
    await h.run()
    h.reads.swap = FAIL(503)
    h.clock.now += 600_000
    await h.run()
    // No run for longer than the mark lasts: it has lapsed, but it is still in the table.
    h.reads.swap = OK
    h.clock.now += DOWN_MARK_MS + 600_000
    const answering = await h.run()
    assert.deepEqual(answering.changed, [], 'one good run is not a recovery')
    assert.deepEqual(answering.failing, ['swap'])
    assert.equal(answering.alert, 'none')
    h.clock.now += 600_000
    const back = await h.run()
    assert.deepEqual(back.changed, [{ target: 'swap', to: 'ok' }])
    assert.match(h.sent.at(-1) ?? '', /Обмін і акції \(DFlow\) знову працює/)
    assert.equal(h.sent.length, 3)
  })

  it('lets only one of two overlapping runs say a message an earlier run still owes, or the owed start', async () => {
    const h = harness()
    h.answer('not_sent')
    await h.run()
    h.reads.rpc = FAIL(503)
    h.clock.now += 600_000
    const refused = await h.run()
    assert.equal(refused.first, true)
    assert.deepEqual(refused.told, [{ target: 'rpc', to: 'failing' }])
    h.answer('sent')
    h.clock.now += 600_000
    const sentBefore = h.sent.length
    const runs = await Promise.all([h.run(), h.run()])
    assert.equal(runs.filter((run) => run.first).length, 1, 'one start message')
    assert.equal(runs.filter((run) => run.told.length > 0).length, 1, 'one failure message')
    // The two runs may share them out: each is said once, by whichever run took it.
    const said = h.sent.slice(sentBefore)
    assert.equal(said.filter((text) => /сторож перевіряє постачальників/.test(text)).length, 1)
    assert.equal(said.filter((text) => /Solana mainnet \(Helius\) не працює/.test(text)).length, 1)
    h.clock.now += 600_000
    assert.equal((await h.run()).alert, 'none', 'and it is owed no more')
  })

  it('does not take an owed message that another run claimed after this one read it', async () => {
    const h = harness()
    h.answer('not_sent')
    await h.run()
    h.reads.rpc = FAIL(503)
    h.clock.now += 600_000
    await h.run()
    h.answer('sent')
    h.clock.now += 600_000
    // The late run reads the marks, then waits while the other run keeps its claims and sends.
    let readDone: () => void = () => undefined
    const lateRead = new Promise<void>((resolve) => {
      readDone = resolve
    })
    let goOn: () => void = () => undefined
    const gate = new Promise<void>((resolve) => {
      goOn = resolve
    })
    const late: ProbeMarks = {
      kind: 'memory',
      add: (id, expiresAt) => h.marks.add(id, expiresAt),
      remove: (id, only) => h.marks.remove(id, only),
      read: (ids) => h.marks.read(ids),
      transaction: (work) =>
        h.marks.transaction((tx) =>
          work({
            ...tx,
            read: async (ids) => {
              const found = await tx.read(ids)
              readDone()
              await gate
              return found
            },
          }),
        ),
    }
    const second = h.run({ marks: late })
    await lateRead
    let release: (answer: 'sent') => void = () => undefined
    let sending: () => void = () => undefined
    const called = new Promise<void>((resolve) => {
      sending = resolve
    })
    const first = h.run({
      send: (text) => {
        h.sent.push(text)
        sending()
        return new Promise((resolve) => {
          release = resolve
        })
      },
    })
    await called
    goOn()
    const lateRun = await second
    assert.equal(lateRun.first, false, "the start is the other run's")
    assert.deepEqual(lateRun.told, [], 'so is the failure')
    assert.equal(lateRun.alert, 'none')
    release('sent')
    const early = await first
    assert.equal(early.first, true)
    assert.deepEqual(early.told, [{ target: 'rpc', to: 'failing' }])
  })

  it('says a message Telegram answered unsure for once more, then counts it as told', async () => {
    const h = harness()
    h.answer('unsure')
    assert.equal((await h.run()).first, true)
    h.clock.now += 600_000
    assert.equal((await h.run()).first, true, 'the start once more')
    h.clock.now += 600_000
    assert.equal((await h.run()).first, false, 'then no more')
    h.reads.rpc = FAIL(503)
    h.clock.now += 600_000
    assert.deepEqual((await h.run()).changed, [{ target: 'rpc', to: 'failing' }])
    h.clock.now += 600_000
    assert.deepEqual((await h.run()).told, [{ target: 'rpc', to: 'failing' }])
    for (let i = 0; i < 3; i += 1) {
      h.clock.now += 600_000
      const quiet = await h.run()
      assert.deepEqual(quiet.told, [])
      assert.equal(quiet.alert, 'none')
    }
    assert.equal(h.sent.length, 4)
    const left = [h.ids.retell.rpc.failing, h.ids.retried.rpc.failing, h.ids.startOwed, h.ids.startRetried]
    assert.equal((await h.marks.read(left)).size, 0, 'nothing left owed')
    // An unsure answer to an earlier message is forgotten once a change overtakes it.
    h.reads.rpc = OK
    h.clock.now += 600_000
    await h.run()
    h.clock.now += 600_000
    const back = await h.run()
    assert.deepEqual(back.changed, [{ target: 'rpc', to: 'ok' }])
    assert.equal(back.alert, 'unsure')
    h.clock.now += 600_000
    assert.deepEqual((await h.run()).told, [{ target: 'rpc', to: 'ok' }], 'the new message gets its one more try')
    h.clock.now += 600_000
    assert.equal((await h.run()).alert, 'none')
  })

  it('says the store message once more after an unsure answer, then waits the hour', async () => {
    const h = harness()
    await h.run()
    const storeAlerts: ProbeStoreAlerts = { lastAt: null }
    h.answer('unsure')
    h.clock.now += 600_000
    assert.equal((await h.run({ marks: BROKEN, storeAlerts })).alert, 'unsure')
    h.clock.now += 600_000
    assert.equal((await h.run({ marks: BROKEN, storeAlerts })).alert, 'unsure', 'once more')
    for (let i = 0; i < 4; i += 1) {
      h.clock.now += 600_000
      assert.equal((await h.run({ marks: BROKEN, storeAlerts })).alert, 'none', 'then counted as told')
    }
    h.clock.now += STORE_ALERT_EVERY_MS
    assert.equal((await h.run({ marks: BROKEN, storeAlerts })).alert, 'unsure', 'the next hour')
  })

  it('says that its marks cannot be reached, with what fails right then, once an hour per instance', async () => {
    const h = harness()
    await h.run()
    h.reads.market = FAIL(429)
    const storeAlerts: ProbeStoreAlerts = { lastAt: null }
    const sentBefore = h.sent.length
    h.clock.now += 600_000
    const down = await h.run({ marks: BROKEN, storeAlerts })
    assert.equal(down.state, 'unavailable')
    assert.equal(down.first, false)
    assert.equal(down.alert, 'sent')
    assert.equal(h.sent.length, sentBefore + 1)
    assert.match(
      h.sent.at(-1) ?? '',
      /^Lunko Edge 9\.9\.9 · сторож\n⚠️ Сторож не може прочитати чи записати свій стан у базі реєстру/,
    )
    assert.match(h.sent.at(-1) ?? '', /⚠️ Ринкові дані \(CoinGecko\) — відмовляє: ліміт запитів або кредити вичерпано/)
    assert.ok(h.logs.some((line) => line === 'probe marks failed Error'))
    for (let i = 0; i < 5; i += 1) {
      h.clock.now += 600_000
      const quiet = await h.run({ marks: BROKEN, storeAlerts })
      assert.equal(quiet.state, 'unavailable')
      assert.equal(quiet.alert, 'none', 'not again within the hour')
    }
    h.clock.now = START + 600_000 + STORE_ALERT_EVERY_MS
    assert.equal((await h.run({ marks: BROKEN, storeAlerts })).alert, 'sent')
    assert.equal(h.sent.length, sentBefore + 2)
    // A refused message is tried again on the next run.
    h.answer('not_sent')
    h.clock.now += STORE_ALERT_EVERY_MS
    assert.equal((await h.run({ marks: BROKEN, storeAlerts })).alert, 'not_sent')
    h.answer('sent')
    h.clock.now += 600_000
    assert.equal((await h.run({ marks: BROKEN, storeAlerts })).alert, 'sent')
  })

  it('reads nothing that is not set up, and needs no bot to run', async () => {
    const h = harness()
    const run = await h.run({ reads: { rpc: OK, market: OK, swap: null }, send: null })
    assert.deepEqual(run.checks.swap, { ok: true, skipped: true, tries: 0, ms: 0, detail: 'off' })
    assert.equal(run.alert, 'off')
    assert.ok(!/DFlow/.test(h.logs.join('\n')))
  })

  it('keeps one alert when two runs overlap: a mark is set or taken by one of them only', async () => {
    const h = harness()
    await h.run()
    h.reads.market = FAIL(500)
    h.clock.now += 600_000
    const [one, two] = await Promise.all([h.run(), h.run()])
    assert.equal([one, two].filter((run) => run.changed.length > 0).length, 1)
    assert.equal(h.sent.length, 2)
  })

  it('names marks by keyed hashes: one per version for the start, the same for the rest', () => {
    const a = probeMarkIds(SECRET, '1.0.0')
    const b = probeMarkIds(SECRET, '1.0.1')
    const c = probeMarkIds(Buffer.alloc(32, 6), '1.0.0')
    const retell = [...Object.values(a.retell), ...Object.values(a.retried)].flatMap(({ failing, ok }) => [failing, ok])
    const all = [
      a.lastRun,
      a.started,
      a.startOwed,
      a.startRetried,
      ...Object.values(a.down),
      ...Object.values(a.recovering),
      ...retell,
    ]
    for (const id of all) assert.match(id, /^[0-9a-f]{64}$/)
    assert.equal(new Set(all).size, all.length, 'every mark has an id of its own')
    assert.notEqual(a.started, b.started)
    assert.notEqual(a.startOwed, b.startOwed)
    assert.notEqual(a.startRetried, b.startRetried)
    assert.equal(a.lastRun, b.lastRun)
    assert.deepEqual(a.down, b.down)
    assert.notEqual(a.lastRun, c.lastRun)
  })
})

/** An Edge with every provider faked in one fetch; each can be made to fail. */
async function startWatchedEdge(
  env: Record<string, string> = {},
  change: (config: EdgeConfig) => EdgeConfig = (c) => c,
  probeMarks?: ProbeMarks,
) {
  const fails = { rpc: 0, market: 0, swap: 0, stocks: 0, telegram: 0 }
  const calls: { host: string; path: string; body: string }[] = []
  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url)
    const body = typeof init?.body === 'string' ? init.body : ''
    calls.push({ host: url.host, path: url.pathname, body })
    const json = (status: number, value: unknown) =>
      new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json' } })
    if (url.host === 'mainnet.rpc.invalid') {
      if (fails.rpc) return json(fails.rpc, { error: 'busy' })
      const request = JSON.parse(body) as { id: number }
      return json(200, { jsonrpc: '2.0', id: request.id, result: 350_123_456 })
    }
    if (url.host === 'pro-api.coingecko.com' && url.pathname === '/api/v3/simple/price') {
      if (fails.market) return json(fails.market, { error: 'busy' })
      return json(200, { solana: { usd: 123.45 } })
    }
    if (url.host === 'quote-api.dflow.net' && url.pathname === '/equities') {
      if (fails.stocks) return json(fails.stocks, { msg: 'busy' })
      return json(200, EQUITIES)
    }
    if (url.host === 'quote-api.dflow.net' && url.pathname === '/order') {
      if (fails.swap) return json(fails.swap, { msg: 'busy' })
      assert.equal(url.searchParams.get('userPublicKey'), null, 'the watcher quotes without a wallet')
      return json(200, { executionMode: 'sync', inAmount: url.searchParams.get('amount'), outAmount: '1234567' })
    }
    if (url.host === 'api.telegram.org') {
      if (fails.telegram) return json(fails.telegram, { ok: false, error_code: fails.telegram })
      return json(200, { ok: true, result: { message_id: calls.length } })
    }
    throw new TypeError(`unexpected host ${url.host}`)
  }) as typeof fetch
  const logs: string[] = []
  const clock = { now: START }
  const config = change(
    loadConfig({
      COINGECKO_API_KEY: CG_KEY,
      COINGECKO_PLAN: 'pro',
      DFLOW_API_KEY: DFLOW_KEY,
      RPC_MAINNET_URL: 'https://mainnet.rpc.invalid/',
      RATE_LIMIT_PER_MINUTE: '1000',
      TELEGRAM_FEEDBACK_BOT_TOKEN: BOT_TOKEN,
      TELEGRAM_FEEDBACK_CHAT_ID: '-1001234567890',
      ...REPORT_ENV,
      ...env,
    }),
  )
  const app = createEdgeApp(config, { fetchImpl, log: (line) => logs.push(line), now: () => clock.now, probeMarks })
  const server = createServer((req, res) => void app.handle(req, res))
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  const get = async (path: string, headers: Record<string, string> = {}) => {
    const response = await fetch(`${base}${path}`, { headers })
    const text = await response.text()
    return { status: response.status, headers: response.headers, body: text ? JSON.parse(text) : null, text }
  }
  const telegram = () => calls.filter((call) => call.host === 'api.telegram.org')
  return { base, calls, clock, fails, get, logs, telegram, close: () => server.close() }
}

describe('Lunko Edge · watcher routes', () => {
  it('runs only for the scheduler, reads each provider once, and tells the operator what changed', async () => {
    const edge = await startWatchedEdge()
    try {
      assert.equal((await edge.get('/cron/probe')).status, 401)
      assert.equal((await edge.get('/cron/probe', { authorization: 'Bearer wrong' })).status, 401)
      assert.equal(edge.calls.length, 0, 'nothing is read without the secret')

      const first = await edge.get('/cron/probe', REPORT_HEADERS)
      assert.equal(first.status, 200)
      assert.equal(first.body.first, true)
      assert.equal(first.body.alert, 'sent')
      assert.deepEqual(first.body.failing, [])
      assert.deepEqual(
        edge.calls.filter((call) => call.host !== 'api.telegram.org').map((call) => `${call.host}${call.path}`),
        [
          'mainnet.rpc.invalid/',
          'pro-api.coingecko.com/api/v3/simple/price',
          'quote-api.dflow.net/order',
          'quote-api.dflow.net/equities',
        ],
        'one cheap read per provider, and the stock list',
      )
      assert.equal(JSON.parse(edge.calls[0]?.body ?? '{}').method, 'getSlot')
      const sent = JSON.parse(edge.telegram()[0]?.body ?? '{}')
      assert.equal(sent.chat_id, '-1001234567890')
      assert.match(sent.text, /^Lunko Edge 0\.3\.16: сторож перевіряє постачальників\./)

      edge.fails.market = 429
      edge.clock.now += 600_000
      const down = await edge.get('/cron/probe', REPORT_HEADERS)
      assert.deepEqual(down.body.failing, ['market'])
      assert.equal(down.body.alert, 'sent')
      assert.match(JSON.parse(edge.telegram().at(-1)?.body ?? '{}').text, /Ринкові дані \(CoinGecko\) не працює/)
      edge.clock.now += 600_000
      assert.equal((await edge.get('/cron/probe', REPORT_HEADERS)).body.alert, 'none')
      assert.equal(edge.telegram().length, 2)

      const text = JSON.stringify(down.body) + edge.logs.join('\n')
      for (const secret of [CG_KEY, DFLOW_KEY, BOT_TOKEN, '-1001234567890', 'mainnet.rpc.invalid']) {
        assert.ok(!text.includes(secret), secret)
      }
      assert.ok(
        edge.logs.some((line) =>
          /^probe rpc=ok market=http_429 swap=ok changed=1 first=0 alert=sent state=memory$/.test(line),
        ),
      )
    } finally {
      edge.close()
    }
  })

  it('shows the state coarse in public, in full with the secret, and keeps /health to status and version', async () => {
    const edge = await startWatchedEdge()
    try {
      const before = await edge.get('/health/upstream')
      assert.equal(before.status, 200)
      assert.deepEqual(before.body, { status: 'unknown', checkedAt: null })
      assert.match(before.headers.get('cache-control') ?? '', /s-maxage=60/)

      edge.fails.swap = 503
      await edge.get('/cron/probe', REPORT_HEADERS)
      edge.clock.now += 31_000
      const after = await edge.get('/health/upstream')
      assert.deepEqual(after.body, { status: 'failing', checkedAt: new Date(START).toISOString() })
      assert.ok(!/swap|dflow/i.test(after.text), 'which provider fails is not public')

      assert.deepEqual((await edge.get('/health')).body, { status: 'ok', version: '0.3.16' })
      const full = await edge.get('/health', REPORT_HEADERS)
      assert.equal(full.body.watcher.marks, 'memory')
      assert.equal(full.body.watcher.status, 'failing')
      assert.deepEqual(full.body.watcher.failing, [{ target: 'swap', since: new Date(START).toISOString() }])
      assert.equal(full.body.watcher.lastRunHere.checks.swap.detail, 'http_503')
      assert.equal(full.body.watcher.lastRunHere.alert, 'sent')
    } finally {
      edge.close()
    }
  })

  it('answers the run even when the operator bot is not set up or refuses', async () => {
    const quiet = await startWatchedEdge({ TELEGRAM_FEEDBACK_BOT_TOKEN: '', TELEGRAM_FEEDBACK_CHAT_ID: '' })
    try {
      const run = await quiet.get('/cron/probe', REPORT_HEADERS)
      assert.equal(run.status, 200)
      assert.equal(run.body.alert, 'off')
      assert.equal(quiet.telegram().length, 0)
    } finally {
      quiet.close()
    }
    const refused = await startWatchedEdge()
    try {
      refused.fails.telegram = 400
      assert.equal((await refused.get('/cron/probe', REPORT_HEADERS)).body.alert, 'not_sent')
      refused.fails.telegram = 0
      refused.clock.now += 600_000
      const again = await refused.get('/cron/probe', REPORT_HEADERS)
      assert.equal(again.body.first, true, 'the start is said again once Telegram takes it')
      assert.equal(again.body.alert, 'sent')
    } finally {
      refused.close()
    }
  })

  it('answers 503 when its marks cannot be reached, and tells the operator once an hour', async () => {
    const edge = await startWatchedEdge({}, (config) => config, BROKEN)
    try {
      edge.fails.swap = 503
      const run = await edge.get('/cron/probe', REPORT_HEADERS)
      assert.equal(run.status, 503)
      assert.equal(run.body.state, 'unavailable')
      assert.deepEqual(run.body.failing, ['swap'])
      assert.equal(run.body.alert, 'sent')
      const text = JSON.parse(edge.telegram()[0]?.body ?? '{}').text as string
      assert.match(text, /базі реєстру/)
      assert.match(text, /Обмін і акції \(DFlow\) — збій на боці постачальника/)
      edge.clock.now += 600_000
      const again = await edge.get('/cron/probe', REPORT_HEADERS)
      assert.equal(again.status, 503)
      assert.equal(again.body.alert, 'none')
      assert.equal(edge.telegram().length, 1)
      assert.deepEqual((await edge.get('/health/upstream')).body, { status: 'unknown', checkedAt: null })
    } finally {
      edge.close()
    }
  })

  it("takes a person's good market answer in the past ten minutes as the check, and calls only when quiet", async () => {
    const edge = await startWatchedEdge()
    const priceCalls = () =>
      edge.calls.filter((call) => call.host === 'pro-api.coingecko.com' && call.path === '/api/v3/simple/price').length
    try {
      assert.equal((await edge.get('/market/price?ids=solana&vs=usd')).status, 200)
      assert.equal(priceCalls(), 1)
      edge.clock.now += 9 * 60_000
      const seen = await edge.get('/cron/probe', REPORT_HEADERS)
      assert.deepEqual(seen.body.checks.market, { ok: true, tries: 0, ms: 0, detail: 'seen' })
      assert.equal(priceCalls(), 1, 'no call of its own')
      assert.deepEqual((await edge.get('/health', REPORT_HEADERS)).body.marketData.probe, { calls: 0, seen: 1 })

      edge.clock.now += 2 * 60_000
      const quiet = await edge.get('/cron/probe', REPORT_HEADERS)
      assert.equal(quiet.body.checks.market.detail, 'ok')
      assert.equal(priceCalls(), 2, 'past ten minutes it calls')

      // A person's read that fails after a good one: the watcher calls, and sees it.
      edge.clock.now += 60_000
      assert.equal((await edge.get('/market/price?ids=solana,usd-coin&vs=usd')).status, 200)
      edge.clock.now += 60_000
      edge.fails.market = 429
      assert.equal((await edge.get('/market/price?ids=bitcoin&vs=usd')).status, 503)
      const failing = await edge.get('/cron/probe', REPORT_HEADERS)
      assert.equal(failing.body.checks.market.detail, 'http_429')
      assert.deepEqual(failing.body.failing, ['market'])
      assert.deepEqual(
        (await edge.get('/health', REPORT_HEADERS)).body.marketData.probe,
        { calls: 3, seen: 1 },
        'one quiet call, two tries',
      )
    } finally {
      edge.close()
    }
  })

  it('reads the stock list with the production key, and says when DFlow does not give it', async () => {
    const edge = await startWatchedEdge()
    const listCalls = () => edge.calls.filter((call) => call.path === '/equities').length
    try {
      await edge.get('/cron/probe', REPORT_HEADERS)
      assert.equal(listCalls(), 1)
      edge.clock.now += 600_000
      await edge.get('/cron/probe', REPORT_HEADERS)
      assert.equal(listCalls(), 1, 'a copy within its hour is the check')
      edge.fails.stocks = 503
      edge.clock.now += 60 * 60_000
      const down = await edge.get('/cron/probe', REPORT_HEADERS)
      assert.equal(down.body.checks.swap.detail, 'stock_list_unreadable')
      assert.deepEqual(down.body.failing, ['swap'])
      assert.equal(listCalls(), 3, 'past its hour DFlow is asked, twice')
      assert.match(
        JSON.parse(edge.telegram().at(-1)?.body ?? '{}').text,
        /Обмін і акції \(DFlow\) не працює: не дає списку акцій/,
      )
      const report = await edge.get('/health', REPORT_HEADERS)
      assert.equal(report.body.swap.stockList.failures, 2)
      assert.equal(report.body.swap.stockList.lastGoodAt, new Date(START).toISOString())
    } finally {
      edge.close()
    }
  })

  it('counts swaps switched off in production as failing, and says so', async () => {
    const edge = await startWatchedEdge({}, (config) => ({
      ...config,
      production: true,
      dflow: { apiKey: undefined, mode: 'off' },
    }))
    try {
      const run = await edge.get('/cron/probe', REPORT_HEADERS)
      assert.equal(run.status, 200)
      assert.equal(run.body.checks.swap.detail, 'not_configured')
      assert.deepEqual(run.body.failing, ['swap'])
      assert.ok(!edge.calls.some((call) => call.host === 'quote-api.dflow.net'))
      assert.match(
        JSON.parse(edge.telegram()[0]?.body ?? '{}').text,
        /⚠️ Обмін і акції \(DFlow\) — вимкнено: на цьому Edge немає ключа/,
      )
    } finally {
      edge.close()
    }
  })

  it('does not read swaps when they are off outside production', async () => {
    const edge = await startWatchedEdge({}, (config) => ({ ...config, dflow: { apiKey: undefined, mode: 'off' } }))
    try {
      const run = await edge.get('/cron/probe', REPORT_HEADERS)
      assert.equal(run.status, 200)
      assert.equal(run.body.checks.swap.detail, 'off')
      assert.ok(!edge.calls.some((call) => call.host === 'quote-api.dflow.net'))
      assert.ok(!/DFlow/.test(JSON.parse(edge.telegram()[0]?.body ?? '{}').text))
    } finally {
      edge.close()
    }
  })
})
