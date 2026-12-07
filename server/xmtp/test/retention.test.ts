// Mia's message retention (retention.ts) against a fake message database: what a sweep deletes,
// what it leaves, that it reaches every conversation, every old message and the reactions folded
// into it, and that it deletes only locally.

import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { Timestamp } from '@xmtp/node-sdk'

import {
  MESSAGE_RETENTION_MS,
  type MessageStore,
  sweepCutoff,
  SWEEP_EVERY_MS,
  sweepMessages,
  type SweptConversation,
  UNUSED_KINDS,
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
  const calls = { deleteForEveryone: 0, deleteLocally: 0, lists: [] as Record<string, unknown>[], looks: 0 }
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
  it('deletes what was stored more than 23 hours ago, and nothing younger, only locally', async () => {
    const conversations: FakeConversation[] = [
      {
        createdAt: NOW - 30 * HOUR,
        id: 'c1',
        messages: [
          { id: 'old-25h', insertedAt: NOW - 25 * HOUR },
          { id: 'old-23h1m', insertedAt: NOW - 23 * HOUR - MINUTE },
          { id: 'young-22h', insertedAt: NOW - 22 * HOUR },
          { id: 'young-1h', insertedAt: NOW - HOUR },
        ],
      },
    ]
    const { calls, store } = fakeStore(conversations)
    const result = await sweepMessages(store, sweepCutoff(NOW))
    assert.deepEqual(result, { conversations: 1, deleted: 2, kept: 0 })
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
    assert.deepEqual(await sweepMessages(store, sweepCutoff(NOW)), { conversations: 1, deleted: 3, kept: 0 })
    assert.deepEqual(left(conversations), ['young', 'young-reaction'])
  })

  it('reactions and read receipts leave as they arrive; text stays for the sweep', () => {
    assert.ok(UNUSED_KINDS.has('reaction') && UNUSED_KINDS.has('readReceipt'))
    assert.ok(!UNUSED_KINDS.has('text') && !UNUSED_KINDS.has('groupUpdated'))
  })

  it('with an hourly sweep, no message is older than a day when it goes', () => {
    assert.equal(sweepCutoff(NOW), NOW - 23 * HOUR)
    assert.equal(MESSAGE_RETENTION_MS, 24 * HOUR)
    assert.equal(SWEEP_EVERY_MS, HOUR)
    // A message stored at 0; sweeps every hour at any minute: the first one that takes it.
    for (let phase = 0; phase < HOUR; phase += 7 * MINUTE) {
      let sweep = phase
      while (!(0 < sweepCutoff(sweep))) sweep += SWEEP_EVERY_MS
      assert.ok(sweep <= MESSAGE_RETENTION_MS, `taken at ${sweep / HOUR} h`)
      assert.ok(sweep > MESSAGE_RETENTION_MS - SWEEP_EVERY_MS)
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
    assert.deepEqual(result, { conversations: 1_201, deleted: 1_201, kept: 0 })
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
    assert.deepEqual(await sweepMessages(store, sweepCutoff(NOW)), { conversations: 1, deleted: 1_234, kept: 0 })
    assert.deepEqual(left(conversations), ['fresh'])
  })

  it('an empty database is a quiet sweep', async () => {
    const { calls, store } = fakeStore([])
    assert.deepEqual(await sweepMessages(store, sweepCutoff(NOW)), { conversations: 0, deleted: 0, kept: 0 })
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
    assert.deepEqual(result, { conversations: 1, deleted: 2, kept: 2 })
    assert.deepEqual(left(conversations), ['fails', 'stays'])
    assert.equal(calls.deleteLocally, 3, 'each tried once')

    // The next sweep tries them again.
    const again = fakeStore(conversations)
    assert.deepEqual(await sweepMessages(again.store, sweepCutoff(NOW + HOUR)), { conversations: 1, deleted: 2, kept: 0 })
    assert.deepEqual(left(conversations), [])
  })

  it('a full page that will not go is tried once, not looked at over and over', async () => {
    // One page (500) of messages the database keeps whatever it is told.
    const stuck = Array.from({ length: 500 }, (_, index) => ({ id: `s${index}`, insertedAt: NOW - 30 * HOUR + index }))
    const conversations: FakeConversation[] = [{ createdAt: NOW - 40 * HOUR, id: 'c1', messages: stuck }]
    const { calls, store } = fakeStore(conversations, { stubborn: new Set(stuck.map((message) => message.id)) })
    assert.deepEqual(await sweepMessages(store, sweepCutoff(NOW)), { conversations: 1, deleted: 500, kept: 500 })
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
    assert.deepEqual(await sweepMessages(first.store, sweepCutoff(NOW)), { conversations: 1, deleted: 0, kept: 1 })
    assert.deepEqual(left(conversations), ['old', 'stuck'])
    const again = fakeStore(conversations)
    assert.deepEqual(await sweepMessages(again.store, sweepCutoff(NOW + HOUR)), { conversations: 1, deleted: 2, kept: 0 })
    assert.deepEqual(left(conversations), [])
  })
})
