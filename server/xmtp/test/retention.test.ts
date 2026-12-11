// Mia's message retention (retention.ts) against a fake message database: what a sweep deletes,
// what it leaves, that it reaches every conversation, every old message and the reactions folded
// into it, and that it deletes only locally; then the wiring on a mocked clock: the start pass, the
// pass every 30 minutes, a pass given up after 10, the 23 h 10 min bound through a failed pass, the
// next pass starting after the conversation one stopped in (so one that always fails or hangs holds up
// none of the others), the "late" line, and the drop of unused messages as they arrive.

import assert from 'node:assert/strict'
import { afterEach, beforeEach, describe, it, mock } from 'node:test'

import { Timestamp } from '@xmtp/node-sdk'

import {
  keepRetention,
  LATE_AFTER,
  MESSAGE_RETENTION_MS,
  type MessageStore,
  SWEEP_AGE_MS,
  sweepCutoff,
  SWEEP_EVERY_MS,
  SWEEP_TIMEOUT_MS,
  sweepMessages,
  type SweptConversation,
  UNUSED_KINDS,
  WORST_CASE_AGE_MS,
} from '../retention.ts'

const HOUR = 60 * 60 * 1000
const MINUTE = 60 * 1000
const NOW = Date.parse('2026-12-07T12:00:00Z')

const ns = (ms: number) => BigInt(ms) * 1_000_000n

interface FakeMessage {
  id: string
  insertedAt: number
  /** Reactions to it: the SDK lists them only folded into the message they answer. */
  reactions?: FakeMessage[]
}

interface FakeConversation {
  id: string
  createdAt: number
  messages: FakeMessage[]
}

/** A message database as the SDK lists it: newest conversations first, oldest messages first. */
function fakeStore(conversations: FakeConversation[], options: { failing?: Set<string>; stubborn?: Set<string> } = {}) {
  const calls = {
    deleteForEveryone: 0,
    deleteLocally: 0,
    /** Ids the database let go, in order. */
    deleted: [] as string[],
    lists: [] as Record<string, unknown>[],
    looks: 0,
  }
  const view = (conversation: FakeConversation): SweptConversation => ({
    createdAt: new Timestamp(ns(conversation.createdAt)),
    id: conversation.id,
    async messages({ insertedBefore, limit }) {
      calls.looks += 1
      return conversation.messages
        .filter((message) => ns(message.insertedAt) < insertedBefore.ns)
        .sort((a, b) => a.insertedAt - b.insertedAt)
        .slice(0, limit)
        .map((message) => ({ id: message.id, reactions: (message.reactions ?? []).map(({ id }) => ({ id })) }))
    },
  })
  const store: MessageStore & { conversations: { deleteMessage(id: string): Promise<string> } } = {
    conversations: {
      async list(listOptions) {
        calls.lists.push({ ...listOptions })
        const before = listOptions.createdBefore?.ns
        return conversations
          .filter((conversation) => {
            if (before === undefined) return true
            const created = ns(conversation.createdAt)
            return created < before || (created === before && conversation.id < String(listOptions.beforeId))
          })
          .sort((a, b) => b.createdAt - a.createdAt || (a.id < b.id ? 1 : -1))
          .slice(0, listOptions.limit)
          .map(view)
      },
      async deleteMessageLocally(id) {
        calls.deleteLocally += 1
        if (options.failing?.has(id)) throw new Error('database is locked')
        if (options.stubborn?.has(id)) return
        calls.deleted.push(id)
        for (const conversation of conversations) {
          conversation.messages = conversation.messages.filter((message) => message.id !== id)
          for (const message of conversation.messages) {
            message.reactions = message.reactions?.filter((reaction) => reaction.id !== id)
          }
        }
      },
      async deleteMessage(id) {
        calls.deleteForEveryone += 1
        return id
      },
    },
  }
  return { calls, store }
}

const left = (conversations: FakeConversation[]) =>
  conversations.flatMap((conversation) =>
    conversation.messages.flatMap((message) => [
      message.id,
      ...(message.reactions ?? []).map((reaction) => reaction.id),
    ]),
  )

describe('what a sweep takes', () => {
  it('deletes what was stored more than 22 hours ago, and nothing younger, only locally', async () => {
    const conversations: FakeConversation[] = [
      {
        createdAt: NOW - 30 * HOUR,
        id: 'c1',
        messages: [
          { id: 'old-25h', insertedAt: NOW - 25 * HOUR },
          { id: 'old-22h1m', insertedAt: NOW - 22 * HOUR - MINUTE },
          { id: 'young-22h', insertedAt: NOW - 22 * HOUR },
          { id: 'young-1h', insertedAt: NOW - HOUR },
        ],
      },
    ]
    const { calls, store } = fakeStore(conversations)
    const result = await sweepMessages(store, sweepCutoff(NOW))
    assert.deepEqual(result, { conversations: 1, deleted: 2, kept: 0, timedOut: false })
    assert.deepEqual(left(conversations), ['young-22h', 'young-1h'])
    assert.equal(calls.deleteForEveryone, 0, 'nothing is deleted for the other side')
  })

  it('takes the reactions to an old message with it, even recent ones, and leaves a young message’s', async () => {
    const conversations: FakeConversation[] = [
      {
        createdAt: NOW - 30 * HOUR,
        id: 'c1',
        messages: [
          {
            id: 'old',
            insertedAt: NOW - 25 * HOUR,
            reactions: [
              { id: 'old-reaction', insertedAt: NOW - 24 * HOUR },
              { id: 'recent-reaction', insertedAt: NOW - HOUR },
            ],
          },
          { id: 'young', insertedAt: NOW - 2 * HOUR, reactions: [{ id: 'young-reaction', insertedAt: NOW - HOUR }] },
        ],
      },
    ]
    const { store } = fakeStore(conversations)
    assert.deepEqual(await sweepMessages(store, sweepCutoff(NOW)), {
      conversations: 1,
      deleted: 3,
      kept: 0,
      timedOut: false,
    })
    assert.deepEqual(left(conversations), ['young', 'young-reaction'])
  })

  it('reactions and read receipts leave as they arrive; text stays for the sweep', () => {
    assert.ok(UNUSED_KINDS.has('reaction') && UNUSED_KINDS.has('readReceipt'))
    assert.ok(!UNUSED_KINDS.has('text') && !UNUSED_KINDS.has('groupUpdated'))
  })

  it('takes every message within 23 h 10 min, even when one pass fails: 50 minutes inside the day', () => {
    assert.equal(MESSAGE_RETENTION_MS, 24 * HOUR)
    assert.equal(SWEEP_AGE_MS, 22 * HOUR)
    assert.equal(SWEEP_EVERY_MS, 30 * MINUTE)
    assert.equal(SWEEP_TIMEOUT_MS, 10 * MINUTE)
    assert.equal(sweepCutoff(NOW), NOW - 22 * HOUR)
    assert.equal(WORST_CASE_AGE_MS, 23 * HOUR + 10 * MINUTE)
    assert.ok(WORST_CASE_AGE_MS <= MESSAGE_RETENTION_MS - 30 * MINUTE, 'at least half an hour to spare')
    // A message stored at 0; passes every 30 minutes at any phase. The first pass that would take
    // it fails; the next one takes it and ends within its time limit.
    for (let phase = 0; phase < SWEEP_EVERY_MS; phase += 3 * MINUTE) {
      let pass = phase
      while (!(0 < sweepCutoff(pass))) pass += SWEEP_EVERY_MS
      assert.ok(pass + SWEEP_TIMEOUT_MS <= SWEEP_AGE_MS + SWEEP_EVERY_MS + SWEEP_TIMEOUT_MS, 'every pass succeeds')
      assert.ok(pass + SWEEP_EVERY_MS + SWEEP_TIMEOUT_MS <= WORST_CASE_AGE_MS, `one fails: gone by ${pass / HOUR} h`)
    }
  })
})

describe('every conversation, every old message', () => {
  it('reaches all conversations past one page, with all consent states and duplicate DMs', async () => {
    // 1 201 conversations, many created at the same moment: the list resumes by time and id.
    const conversations: FakeConversation[] = Array.from({ length: 1_201 }, (_, index) => ({
      createdAt: NOW - 48 * HOUR - Math.floor(index / 7) * MINUTE,
      id: `c${String(index).padStart(5, '0')}`,
      messages: [{ id: `m${index}`, insertedAt: NOW - 30 * HOUR }],
    }))
    const { calls, store } = fakeStore(conversations)
    const result = await sweepMessages(store, sweepCutoff(NOW))
    assert.deepEqual(result, { conversations: 1_201, deleted: 1_201, kept: 0, timedOut: false })
    assert.deepEqual(left(conversations), [])
    assert.equal(calls.lists.length, 3)
    for (const options of calls.lists) {
      assert.deepEqual(options.consentStates, ['allowed', 'unknown', 'denied'])
      assert.equal(options.includeDuplicateDms, true)
      assert.equal(options.orderBy, 'createdAt')
    }
  })

  it('goes through more old messages than one page', async () => {
    const conversations: FakeConversation[] = [
      {
        createdAt: NOW - 72 * HOUR,
        id: 'busy',
        messages: [
          ...Array.from({ length: 1_234 }, (_, index) => ({ id: `old${index}`, insertedAt: NOW - 70 * HOUR + index })),
          { id: 'fresh', insertedAt: NOW - MINUTE },
        ],
      },
    ]
    const { store } = fakeStore(conversations)
    assert.deepEqual(await sweepMessages(store, sweepCutoff(NOW)), {
      conversations: 1,
      deleted: 1_234,
      kept: 0,
      timedOut: false,
    })
    assert.deepEqual(left(conversations), ['fresh'])
  })

  it('started in the middle of the list, goes to its end and then round from the top, once each', async () => {
    const conversations: FakeConversation[] = ['c3', 'c2', 'c1'].map((id, index) => ({
      createdAt: NOW - (30 + 10 * index) * HOUR,
      id,
      messages: [{ id: `${id}-old`, insertedAt: NOW - 25 * HOUR }],
    }))
    const { calls, store } = fakeStore(conversations)
    const entered: string[] = []
    const from = { beforeId: 'c3', createdBefore: new Timestamp(ns(NOW - 30 * HOUR)) }
    const result = await sweepMessages(store, sweepCutoff(NOW), Number.POSITIVE_INFINITY, {
      from,
      onEnter: (cursor) => entered.push(cursor.beforeId),
    })
    assert.deepEqual(result, { conversations: 3, deleted: 3, kept: 0, timedOut: false })
    assert.deepEqual(calls.deleted, ['c2-old', 'c1-old', 'c3-old'])
    assert.deepEqual(entered, ['c2', 'c1', 'c3'])
    assert.equal(calls.lists[0]?.beforeId, 'c3', 'starts after the place it was given')
    assert.equal(calls.lists[1]?.beforeId, undefined, 'then from the top')
  })

  it('an empty database is a quiet sweep', async () => {
    const { calls, store } = fakeStore([])
    assert.deepEqual(await sweepMessages(store, sweepCutoff(NOW)), {
      conversations: 0,
      deleted: 0,
      kept: 0,
      timedOut: false,
    })
    assert.equal(calls.lists.length, 1)
  })
})

describe('a message that will not go', () => {
  it('is counted, left for the next sweep, and never loops', async () => {
    const conversations: FakeConversation[] = [
      {
        createdAt: NOW - 30 * HOUR,
        id: 'c1',
        messages: [
          { id: 'fails', insertedAt: NOW - 26 * HOUR },
          { id: 'stays', insertedAt: NOW - 25 * HOUR },
          { id: 'goes', insertedAt: NOW - 24 * HOUR },
        ],
      },
    ]
    const { calls, store } = fakeStore(conversations, { failing: new Set(['fails']), stubborn: new Set(['stays']) })
    const result = await sweepMessages(store, sweepCutoff(NOW))
    assert.deepEqual(result, { conversations: 1, deleted: 2, kept: 2, timedOut: false })
    assert.deepEqual(left(conversations), ['fails', 'stays'])
    assert.equal(calls.deleteLocally, 3, 'each tried once')

    // The next sweep tries them again.
    const again = fakeStore(conversations)
    assert.deepEqual(await sweepMessages(again.store, sweepCutoff(NOW + HOUR)), {
      conversations: 1,
      deleted: 2,
      kept: 0,
      timedOut: false,
    })
    assert.deepEqual(left(conversations), [])
  })

  it('a full page that will not go is tried once, not looked at over and over', async () => {
    // One page (500) of messages the database keeps whatever it is told.
    const stuck = Array.from({ length: 500 }, (_, index) => ({ id: `s${index}`, insertedAt: NOW - 30 * HOUR + index }))
    const conversations: FakeConversation[] = [{ createdAt: NOW - 40 * HOUR, id: 'c1', messages: stuck }]
    const { calls, store } = fakeStore(conversations, { stubborn: new Set(stuck.map((message) => message.id)) })
    assert.deepEqual(await sweepMessages(store, sweepCutoff(NOW)), {
      conversations: 1,
      deleted: 500,
      kept: 500,
      timedOut: false,
    })
    assert.equal(calls.deleteLocally, 500)
    assert.ok(calls.looks <= 3, `${calls.looks} looks`)
  })

  it('a reaction that will not go keeps its message listed for the next sweep', async () => {
    const conversations: FakeConversation[] = [
      {
        createdAt: NOW - 30 * HOUR,
        id: 'c1',
        messages: [{ id: 'old', insertedAt: NOW - 25 * HOUR, reactions: [{ id: 'stuck', insertedAt: NOW - HOUR }] }],
      },
    ]
    const first = fakeStore(conversations, { failing: new Set(['stuck']) })
    assert.deepEqual(await sweepMessages(first.store, sweepCutoff(NOW)), {
      conversations: 1,
      deleted: 0,
      kept: 1,
      timedOut: false,
    })
    assert.deepEqual(left(conversations), ['old', 'stuck'])
    const again = fakeStore(conversations)
    assert.deepEqual(await sweepMessages(again.store, sweepCutoff(NOW + HOUR)), {
      conversations: 1,
      deleted: 2,
      kept: 0,
      timedOut: false,
    })
    assert.deepEqual(left(conversations), [])
  })
})

describe('a pass that runs long', () => {
  beforeEach(() => mock.timers.enable({ apis: ['Date'], now: NOW }))
  afterEach(() => mock.timers.reset())

  it('stops at its deadline, and the next pass takes the rest', async () => {
    const old = Array.from({ length: 15 }, (_, index) => ({ id: `o${index}`, insertedAt: NOW - 30 * HOUR + index }))
    const conversations: FakeConversation[] = [{ createdAt: NOW - 40 * HOUR, id: 'c1', messages: old }]
    const { store } = fakeStore(conversations)
    // Each deletion takes the database a minute.
    const slow: MessageStore = {
      conversations: {
        list: (options) => store.conversations.list(options),
        async deleteMessageLocally(id) {
          await store.conversations.deleteMessageLocally(id)
          mock.timers.tick(MINUTE)
        },
      },
    }
    const first = await sweepMessages(slow, sweepCutoff(NOW), NOW + SWEEP_TIMEOUT_MS)
    assert.deepEqual(first, { conversations: 1, deleted: 10, kept: 0, timedOut: true })
    assert.equal(left(conversations).length, 5)
    const next = await sweepMessages(slow, sweepCutoff(Date.now()), Date.now() + SWEEP_TIMEOUT_MS)
    assert.deepEqual(next, { conversations: 1, deleted: 5, kept: 0, timedOut: false })
    assert.deepEqual(left(conversations), [])
  })
})

/** Lets every pending promise run (immediates are not mocked). */
async function settle() {
  for (let round = 0; round < 50; round += 1) await new Promise<void>((resolve) => setImmediate(resolve))
}

describe('keepRetention: when Mia sweeps', () => {
  beforeEach(() => mock.timers.enable({ apis: ['setInterval', 'setTimeout', 'Date'], now: NOW }))
  afterEach(() => mock.timers.reset())

  it('sweeps once at start, then every 30 minutes, trimming the files on each tick; logs counts only', async () => {
    const conversations: FakeConversation[] = [
      {
        createdAt: NOW - 30 * HOUR,
        id: 'c1',
        messages: [
          { id: 'old', insertedAt: NOW - 22 * HOUR - MINUTE },
          { id: 'next', insertedAt: NOW - 21 * HOUR - 45 * MINUTE },
          { id: 'young', insertedAt: NOW - HOUR },
        ],
      },
    ]
    const { calls, store } = fakeStore(conversations)
    const lines: string[] = []
    let ticks = 0
    const retention = keepRetention({ log: (line) => lines.push(line), onTick: () => (ticks += 1), store })
    await settle()
    assert.deepEqual(left(conversations), ['next', 'young'], 'the start pass')
    assert.equal(ticks, 0)
    mock.timers.tick(SWEEP_EVERY_MS - 1)
    await settle()
    assert.equal(calls.lists.length, 1, 'no second pass before 30 minutes')
    mock.timers.tick(1)
    await settle()
    assert.equal(ticks, 1)
    assert.deepEqual(left(conversations), ['young'], 'the pass at 30 minutes')
    assert.equal(lines.length, 2)
    for (const line of lines) assert.match(line, /^Old messages: \d+ deleted in \d+ conversations, \d+ ms$/)
    retention.stop()
    mock.timers.tick(2 * SWEEP_EVERY_MS)
    await settle()
    assert.equal(ticks, 1, 'stopped')
  })

  it('a pass already under way is joined, not started twice', async () => {
    const { calls, store } = fakeStore([])
    const retention = keepRetention({ log: () => {}, store })
    assert.equal(retention.sweep(), retention.sweep())
    await settle()
    assert.equal(calls.lists.length, 1)
    retention.stop()
  })

  it('gives up a pass that hangs after 10 minutes, and the next tick sweeps on time', async () => {
    const conversations: FakeConversation[] = [
      { createdAt: NOW - 30 * HOUR, id: 'c1', messages: [{ id: 'old', insertedAt: NOW - 23 * HOUR }] },
    ]
    const { store } = fakeStore(conversations)
    let hang = true
    const hanging: MessageStore = {
      conversations: {
        list: (options) => (hang ? new Promise(() => {}) : store.conversations.list(options)),
        deleteMessageLocally: (id) => store.conversations.deleteMessageLocally(id),
      },
    }
    const lines: string[] = []
    const retention = keepRetention({ log: (line) => lines.push(line), store: hanging })
    await settle()
    mock.timers.tick(SWEEP_TIMEOUT_MS - 1)
    await settle()
    assert.deepEqual(lines, [])
    mock.timers.tick(1)
    await settle()
    assert.deepEqual(lines, ['Old messages: a pass ran past 10 min and was given up; the next starts on time'])
    hang = false
    mock.timers.tick(SWEEP_EVERY_MS - SWEEP_TIMEOUT_MS)
    await settle()
    assert.deepEqual(left(conversations), [], 'the next pass ran')
    assert.equal(lines.length, 2)
    retention.stop()
  })

  it('a pass that fails is logged by its kind only, and the next one runs', async () => {
    const conversations: FakeConversation[] = [
      { createdAt: NOW - 30 * HOUR, id: 'c1', messages: [{ id: 'old', insertedAt: NOW - 23 * HOUR }] },
    ]
    const { store } = fakeStore(conversations)
    let broken = true
    const flaky: MessageStore = {
      conversations: {
        async list(options) {
          if (broken) throw new Error('database is locked at old')
          return store.conversations.list(options)
        },
        deleteMessageLocally: (id) => store.conversations.deleteMessageLocally(id),
      },
    }
    const lines: string[] = []
    const retention = keepRetention({ log: (line) => lines.push(line), store: flaky })
    await settle()
    assert.deepEqual(lines, ['Old messages: a pass failed (Error); the next one tries again'])
    broken = false
    mock.timers.tick(SWEEP_EVERY_MS)
    await settle()
    assert.deepEqual(left(conversations), [])
    retention.stop()
  })
})

describe('keepRetention: a pass that does not finish', () => {
  beforeEach(() => mock.timers.enable({ apis: ['setInterval', 'setTimeout', 'Date'], now: NOW }))
  afterEach(() => mock.timers.reset())

  /**
   * The fake database, failing or hanging on its list while `mode` says so, each delete taking
   * `deleteMs`. `jump` moves only the date, so that a pass reaches its limit by the clock it reads
   * before the timer that gives it up runs.
   */
  function unsteady(conversations: FakeConversation[], deleteMs: number, { jump = false } = {}) {
    const fake = fakeStore(conversations)
    const control = { mode: 'ok' as 'ok' | 'throw' | 'hang' }
    const store: MessageStore = {
      conversations: {
        async list(options) {
          if (control.mode === 'throw') throw new Error('database is locked')
          if (control.mode === 'hang') return new Promise(() => {})
          return fake.store.conversations.list(options)
        },
        async deleteMessageLocally(id) {
          if (jump) mock.timers.setTime(Date.now() + deleteMs)
          else mock.timers.tick(deleteMs)
          await fake.store.conversations.deleteMessageLocally(id)
        },
      },
    }
    return { calls: fake.calls, control, store }
  }

  it('takes a message within 23 h 10 min of its arrival through one failed pass, on the clock', async () => {
    // It arrives just after the start pass's cutoff, so that pass leaves it; the pass that would take
    // it fails; the next one takes it last, after nine other deletions of 55 s each.
    const arrived = sweepCutoff(NOW) + 1
    const conversations: FakeConversation[] = [
      {
        createdAt: NOW - 30 * HOUR,
        id: 'busy',
        messages: Array.from({ length: 9 }, (_, index) => ({ id: `w${index}`, insertedAt: arrived })),
      },
      { createdAt: NOW - 40 * HOUR, id: 'last', messages: [{ id: 'm', insertedAt: arrived }] },
    ]
    const { control, store } = unsteady(conversations, 55_000)
    const lines: string[] = []
    const retention = keepRetention({ log: (line) => lines.push(line), store })
    await settle()
    assert.ok(left(conversations).includes('m'), 'the start pass leaves it')
    control.mode = 'throw'
    mock.timers.tick(SWEEP_EVERY_MS)
    await settle()
    assert.equal(lines.at(-1), 'Old messages: a pass failed (Error); the next one tries again')
    control.mode = 'ok'
    mock.timers.tick(SWEEP_EVERY_MS - 1)
    await settle()
    assert.ok(left(conversations).includes('m'), 'still there just before the next pass')
    mock.timers.tick(1)
    await settle()
    assert.deepEqual(left(conversations), [])
    const age = Date.now() - arrived
    assert.ok(age <= WORST_CASE_AGE_MS, `gone ${(age / MINUTE).toFixed(1)} min after it arrived`)
    assert.ok(age > 23 * HOUR, 'the case is the worst one: past 23 hours')
    assert.match(lines.at(-1) ?? '', /^Old messages: 10 deleted in 2 conversations, \d+ ms$/)
    retention.stop()
  })

  it('hands its place in the list to the next pass, which goes round to the top', async () => {
    // Listed newest first: c3, c2, c1. Each delete takes a minute: the start pass is given up in c2.
    const old = (prefix: string, count: number) =>
      Array.from({ length: count }, (_, index) => ({ id: `${prefix}${index}`, insertedAt: NOW - 30 * HOUR + index }))
    const conversations: FakeConversation[] = [
      { createdAt: NOW - 30 * HOUR, id: 'c3', messages: old('a', 6) },
      { createdAt: NOW - 40 * HOUR, id: 'c2', messages: old('b', 6) },
      { createdAt: NOW - 50 * HOUR, id: 'c1', messages: old('c', 3) },
    ]
    const { calls, store } = unsteady(conversations, MINUTE)
    const lines: string[] = []
    const retention = keepRetention({ log: (line) => lines.push(line), store })
    await settle()
    assert.deepEqual(lines, ['Old messages: a pass ran past 10 min and was given up; the next starts on time'])
    assert.ok(left(conversations).includes('b5') && left(conversations).includes('c0'), 'c2 and c1 are left')
    const listed = calls.lists.length
    mock.timers.tick(SWEEP_EVERY_MS - (Date.now() - NOW))
    await settle()
    assert.equal(
      calls.lists[listed]?.beforeId,
      'c2',
      'the next pass starts after c2, where the last one stopped, and takes c2 last',
    )
    assert.deepEqual(left(conversations), [])
    assert.match(lines.at(-1) ?? '', /^Old messages: \d+ deleted in 3 conversations, \d+ ms$/)
    // Finished: the pass after that starts from the top again.
    const before = calls.lists.length
    mock.timers.tick(SWEEP_EVERY_MS)
    await settle()
    assert.equal(calls.lists[before]?.beforeId, undefined)
    retention.stop()
  })

  it('a pass that stops at its limit hands its place on too, and does not count as finished', async () => {
    const old = (prefix: string, count: number) =>
      Array.from({ length: count }, (_, index) => ({ id: `${prefix}${index}`, insertedAt: NOW - 30 * HOUR + index }))
    const conversations: FakeConversation[] = [
      { createdAt: NOW - 30 * HOUR, id: 'c3', messages: old('a', 8) },
      { createdAt: NOW - 40 * HOUR, id: 'c2', messages: old('b', 8) },
      { createdAt: NOW - 50 * HOUR, id: 'c1', messages: old('c', 4) },
    ]
    const { calls, control, store } = unsteady(conversations, MINUTE, { jump: true })
    const lines: string[] = []
    let due = NOW
    const nextPass = async () => {
      due += SWEEP_EVERY_MS
      mock.timers.tick(due - Date.now())
      await settle()
    }
    const firstList = (from: number) => calls.lists[from]?.beforeId
    const retention = keepRetention({ log: (line) => lines.push(line), store })
    await settle()
    // c3 done, c2 stopped in at 10 minutes.
    assert.match(lines.at(-1) ?? '', /; stopped at its 10 min limit, the rest waits for the next pass$/)
    let listed = calls.lists.length
    await nextPass()
    assert.equal(firstList(listed), 'c2', 'the next pass starts after c2, the one the last pass stopped in')
    assert.match(lines.at(-1) ?? '', /stopped at its 10 min limit/)
    control.mode = 'throw'
    await nextPass()
    assert.deepEqual(
      lines.filter((line) => line.startsWith('Retention is')),
      ['Retention is late: 3 passes in a row did not finish, so messages may stay past a day'],
      'two passes that stopped at their limit and one that failed',
    )
    control.mode = 'ok'
    listed = calls.lists.length
    await nextPass()
    assert.equal(firstList(listed), undefined, 'from the top: the pass that failed entered no conversation')
    assert.equal(lines.at(-1), 'Retention is on time again')
    assert.deepEqual(left(conversations), [])
    retention.stop()
  })

  for (const stuck of ['throws', 'hangs'] as const) {
    it(`a conversation whose messages always ${stuck} holds up none of the others, pass after pass`, async () => {
      // Listed newest first: c4, c3, c2, c1. c2's messages cannot be read; c4 and c3 get messages that
      // grow old only after the pass at 30 minutes.
      const conversations: FakeConversation[] = ['c4', 'c3', 'c2', 'c1'].map((id, index) => ({
        createdAt: NOW - (30 + 10 * index) * HOUR,
        id,
        messages: [{ id: `${id}-a`, insertedAt: NOW - 23 * HOUR }],
      }))
      conversations[0]?.messages.push({ id: 'c4-b', insertedAt: NOW - 21 * HOUR - MINUTE })
      conversations[1]?.messages.push({ id: 'c3-b', insertedAt: NOW - 21 * HOUR - MINUTE })
      const fake = fakeStore(conversations)
      const unreadable = () =>
        stuck === 'throws' ? Promise.reject(new Error('database is locked')) : new Promise<never>(() => {})
      const store: MessageStore = {
        conversations: {
          async list(options) {
            const page = await fake.store.conversations.list(options)
            return page.map((conversation) =>
              conversation.id === 'c2' ? { ...conversation, messages: unreadable } : conversation,
            )
          },
          deleteMessageLocally: (id) => fake.store.conversations.deleteMessageLocally(id),
        },
      }
      const lines: string[] = []
      // To the next pass, letting a pass that hangs be given up 10 minutes in, as the clock would.
      const nextPass = async () => {
        mock.timers.tick(SWEEP_TIMEOUT_MS)
        await settle()
        mock.timers.tick(SWEEP_EVERY_MS - SWEEP_TIMEOUT_MS)
        await settle()
      }
      const retention = keepRetention({ log: (line) => lines.push(line), store })
      await settle()
      assert.deepEqual(left(conversations), ['c4-b', 'c3-b', 'c2-a', 'c1-a'], 'the start pass stops in c2, before c1')
      for (let pass = 2; pass <= 5; pass += 1) {
        const listed = fake.calls.lists.length
        await nextPass()
        assert.equal(fake.calls.lists[listed]?.beforeId, 'c2', `pass ${pass} starts after c2 and comes back to it last`)
        if (pass === 2) assert.deepEqual(left(conversations), ['c4-b', 'c3-b', 'c2-a'], 'c1 is reached')
      }
      assert.deepEqual(left(conversations), ['c2-a'], 'only what c2 holds is left; c4 and c3 are swept on every pass')
      assert.deepEqual(
        lines.filter((line) => line.startsWith('Retention is')),
        ['Retention is late: 3 passes in a row did not finish, so messages may stay past a day'],
      )
      for (const line of lines) assert.ok(!/c[1-4]|locked/.test(line), line)
      retention.stop()
    })
  }

  it('says once that retention is late after three passes in a row that did not finish, and once when it is back', async () => {
    assert.equal(LATE_AFTER, 3)
    const conversations: FakeConversation[] = [
      { createdAt: NOW - 30 * HOUR, id: 'c1', messages: [{ id: 'old', insertedAt: NOW - 23 * HOUR }] },
    ]
    const { control, store } = unsteady(conversations, 0)
    const lines: string[] = []
    const late = () => lines.filter((line) => line.startsWith('Retention is'))
    // To the next pass, letting a pass that hangs be given up 10 minutes in, as the clock would.
    const nextPass = async () => {
      mock.timers.tick(SWEEP_TIMEOUT_MS)
      await settle()
      mock.timers.tick(SWEEP_EVERY_MS - SWEEP_TIMEOUT_MS)
      await settle()
    }
    control.mode = 'throw'
    const retention = keepRetention({ log: (line) => lines.push(line), store })
    await settle()
    control.mode = 'hang'
    await nextPass()
    assert.deepEqual(late(), [], 'two passes that did not finish are not yet late')
    control.mode = 'throw'
    await nextPass()
    assert.deepEqual(late(), ['Retention is late: 3 passes in a row did not finish, so messages may stay past a day'])
    await nextPass()
    assert.equal(late().length, 1, 'one line for the whole run, not one a pass')
    control.mode = 'ok'
    await nextPass()
    assert.equal(lines.at(-1), 'Retention is on time again')
    assert.deepEqual(left(conversations), [])
    await nextPass()
    assert.equal(late().length, 2)
    for (const line of lines) assert.ok(!/c1|old|locked/.test(line), line)
    retention.stop()
  })
})

describe('keepRetention: reactions and read receipts as they arrive', () => {
  beforeEach(() => mock.timers.enable({ apis: ['setInterval', 'setTimeout', 'Date'], now: NOW }))
  afterEach(() => mock.timers.reset())

  it('drops reactions and read receipts, never text', async () => {
    const { calls, store } = fakeStore([])
    const retention = keepRetention({ log: () => {}, store })
    assert.equal(await retention.dropIfUnused({ content: { kind: 'reaction' }, id: 'r1' }), true)
    assert.equal(await retention.dropIfUnused({ content: { kind: 'readReceipt' }, id: 'rr1' }), true)
    assert.equal(await retention.dropIfUnused({ content: { kind: 'text' }, id: 't1' }), false)
    assert.equal(await retention.dropIfUnused({ content: { kind: 'groupUpdated' }, id: 'g1' }), false)
    assert.deepEqual(calls.deleted, ['r1', 'rr1'])
    retention.stop()
  })

  it('tries one that would not go again at the next pass, and then forgets it', async () => {
    const failing = new Set(['rr1'])
    const { calls, store } = fakeStore([], { failing })
    const lines: string[] = []
    const retention = keepRetention({ log: (line) => lines.push(line), store })
    await settle()
    assert.equal(await retention.dropIfUnused({ content: { kind: 'readReceipt' }, id: 'rr1' }), true)
    assert.deepEqual(calls.deleted, [])
    assert.ok(lines.at(-1)?.startsWith('Old messages: a reaction or a read receipt could not be deleted'))
    failing.delete('rr1')
    mock.timers.tick(SWEEP_EVERY_MS)
    await settle()
    assert.deepEqual(calls.deleted, ['rr1'])
    assert.match(lines.at(-1) ?? '', /, 1 unused tried again$/)
    const tries = calls.deleteLocally
    mock.timers.tick(SWEEP_EVERY_MS)
    await settle()
    assert.equal(calls.deleteLocally, tries, 'not tried again once gone')
    retention.stop()
  })
})
