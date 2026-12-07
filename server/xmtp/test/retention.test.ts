// Mia's message retention (retention.ts) against a fake message database: what a sweep deletes,
// what it leaves, that it reaches every conversation, every old message and the reactions folded
// into it, and that it deletes only locally; then the wiring on a mocked clock: the start pass, the
// pass every 30 minutes, a pass given up after 10, and the drop of unused messages as they arrive.

import assert from 'node:assert/strict'
import { afterEach, beforeEach, describe, it, mock } from 'node:test'

import { Timestamp } from '@xmtp/node-sdk'

import {
  keepRetention,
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
    conversation.messages.flatMap((message) => [message.id, ...(message.reactions ?? []).map((reaction) => reaction.id)]),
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
    assert.deepEqual(await sweepMessages(store, sweepCutoff(NOW)), { conversations: 1, deleted: 3, kept: 0, timedOut: false })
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
    assert.deepEqual(await sweepMessages(store, sweepCutoff(NOW)), { conversations: 1, deleted: 1_234, kept: 0, timedOut: false })
    assert.deepEqual(left(conversations), ['fresh'])
  })

  it('an empty database is a quiet sweep', async () => {
    const { calls, store } = fakeStore([])
    assert.deepEqual(await sweepMessages(store, sweepCutoff(NOW)), { conversations: 0, deleted: 0, kept: 0, timedOut: false })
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
    assert.deepEqual(await sweepMessages(again.store, sweepCutoff(NOW + HOUR)), { conversations: 1, deleted: 2, kept: 0, timedOut: false })
    assert.deepEqual(left(conversations), [])
  })

  it('a full page that will not go is tried once, not looked at over and over', async () => {
    // One page (500) of messages the database keeps whatever it is told.
    const stuck = Array.from({ length: 500 }, (_, index) => ({ id: `s${index}`, insertedAt: NOW - 30 * HOUR + index }))
    const conversations: FakeConversation[] = [{ createdAt: NOW - 40 * HOUR, id: 'c1', messages: stuck }]
    const { calls, store } = fakeStore(conversations, { stubborn: new Set(stuck.map((message) => message.id)) })
    assert.deepEqual(await sweepMessages(store, sweepCutoff(NOW)), { conversations: 1, deleted: 500, kept: 500, timedOut: false })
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
    assert.deepEqual(await sweepMessages(first.store, sweepCutoff(NOW)), { conversations: 1, deleted: 0, kept: 1, timedOut: false })
    assert.deepEqual(left(conversations), ['old', 'stuck'])
    const again = fakeStore(conversations)
    assert.deepEqual(await sweepMessages(again.store, sweepCutoff(NOW + HOUR)), { conversations: 1, deleted: 2, kept: 0, timedOut: false })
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
