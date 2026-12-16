import { describe, expect, it, jest } from '@jest/globals'

import type { OlderMark } from './port'
import { connectMessaging } from './xmtp'

/** A chat of 120 messages, one a second, every fifth a reaction; one pair shares a moment. */
const mockMessages = Array.from({ length: 120 }, (_, index) => ({
  content: index % 5 === 4 ? { kind: 'reaction' } : { kind: 'text', value: `m${index}` },
  conversationId: 'dm-1',
  deliveryStatus: 'published',
  // The library's delivery cursor follows the order the phone took the messages in.
  id: `id-${String(index).padStart(3, '0')}`,
  senderInboxId: index % 2 === 0 ? 'inbox-peer' : 'inbox-me',
  // Messages 60 and 61 were sent in the same nanosecond.
  sentAt: { ns: BigInt(index === 61 ? 60 : index) * 1_000_000_000n },
}))

/** A row the library keeps but cannot convert: it is read past and counted as skipped, never returned. */
const mockUnreadable = 'id-030'

const mockAsked: { before: string | null; limit: number; sentBefore: bigint | null }[] = []

type MockRow = (typeof mockMessages)[number]
type MockPosition = { deliveryCursor: string; sentAt: { ns: bigint } }

jest.mock('@xmtp/react-native-sdk', () => {
  const key = (row: MockRow): [bigint, string] => [row.sentAt.ns, row.id]
  const less = (a: [bigint, string], b: [bigint, string]) => a[0] < b[0] || (a[0] === b[0] && a[1] < b[1])
  return {
    Client: {
      create: async () => ({
        conversations: {
          getDmByInboxId: async () => ({
            // The library's paging: newest first, "before" strictly below a position, time bounds as filters.
            messageHistoryPage: async (
              options: { limit: number; sentBefore?: { ns: bigint } },
              before?: MockPosition,
            ) => {
              mockAsked.push({
                before: before?.deliveryCursor ?? null,
                limit: options.limit,
                sentBefore: options.sentBefore?.ns ?? null,
              })
              const rows = mockMessages
                .filter((row) => !options.sentBefore || row.sentAt.ns < options.sentBefore.ns)
                .filter((row) => !before || less(key(row), [before.sentAt.ns, before.deliveryCursor]))
                .sort((a, b) => (less(key(a), key(b)) ? 1 : less(key(b), key(a)) ? -1 : 0))
              const taken = rows.slice(0, options.limit)
              const last = taken.at(-1)
              return {
                hasMore: rows.length > taken.length,
                lastPosition: last ? { deliveryCursor: last.id, sentAt: last.sentAt } : undefined,
                messages: taken.filter((row) => row.id !== mockUnreadable),
                skippedCount: taken.filter((row) => row.id === mockUnreadable).length,
              }
            },
          }),
          streamAllMessages: () => ({ end: async () => undefined, onValue: () => new Promise(() => undefined) }),
        },
        inboxId: 'inbox-me',
      }),
    },
    generateInboxId: () => 'inbox-me',
    LocalSigningKey: { fromHex: () => ({}) },
    Timestamp: function Timestamp(this: { ns: bigint }, mockNs: bigint) {
      this.ns = mockNs
    },
  }
})
jest.mock('expo-secure-store', () => ({
  getItemAsync: async (key: string) =>
    key === 'messaging.opened-inbox' ? null : key === 'messaging.database-key' ? 'ab'.repeat(32) : 'cd'.repeat(32),
  setItemAsync: async () => undefined,
}))
jest.mock('expo-file-system', () => ({ Directory: class {}, Paths: { document: {} } }))

async function openSession() {
  return connectMessaging({
    getToken: async () => ({ expiresAt: '2030-01-01T00:00:00Z', token: 't' }),
    onError: () => undefined,
    onText: () => undefined,
    serverUrl: 'https://xmtp.test',
  })
}

const SECOND = 1_000_000_000n

describe('older texts of a chat', () => {
  it('reads page after page back to the first message, past reactions and an unreadable row, missing none', async () => {
    const session = await openSession()
    const seen = new Set<string>()
    // The chat shows the newest messages; the first older read starts at the oldest one shown, m100.
    let from: OlderMark | null = { beforeNs: 100n * SECOND + 1n }
    let pages = 0
    while (from !== null && pages < 10) {
      const page = await session.olderHistory!('inbox-peer', from, 50)
      for (const text of page.texts) seen.add(text.text)
      // Oldest first, as the chat shows them.
      const times = page.texts.map((text) => text.sentAt.getTime())
      expect([...times].sort((a, b) => a - b)).toEqual(times)
      from = page.next
      pages += 1
    }
    expect(from).toBeNull()
    expect(pages).toBe(3)
    const expected = mockMessages
      .slice(0, 101)
      .filter((message) => message.content.kind === 'text' && message.id !== mockUnreadable)
      .map((message) => (message.content as { value: string }).value)
    expect([...seen].sort()).toEqual([...expected].sort())
    // The pair that shares a moment is both there.
    expect(seen.has('m60') && seen.has('m61')).toBe(true)
  })

  it('filters the first read by time and goes on from the last row the library read', async () => {
    const session = await openSession()
    const first = await session.olderHistory!('inbox-peer', { beforeNs: 120n * SECOND }, 10)
    expect(mockAsked.at(-1)).toEqual({ before: null, limit: 10, sentBefore: 120n * SECOND })
    expect(first.next?.beforeNs).toBe(110n * SECOND)
    await session.olderHistory!('inbox-peer', first.next!, 10)
    expect(mockAsked.at(-1)).toEqual({ before: 'id-110', limit: 10, sentBefore: null })
  })

  it('goes on past a page with no text in it, and says nothing is older at the very first message', async () => {
    const session = await openSession()
    // Message 4 is a reaction: nothing to show, yet older messages remain.
    const reaction = await session.olderHistory!('inbox-peer', { beforeNs: 5n * SECOND }, 1)
    expect(reaction.texts).toEqual([])
    expect(reaction.next).not.toBeNull()
    const start = await session.olderHistory!('inbox-peer', { beforeNs: 3n * SECOND }, 50)
    expect(start.texts.map((text) => text.text)).toEqual(['m0', 'm1', 'm2'])
    expect(start.next).toBeNull()
  })
})
