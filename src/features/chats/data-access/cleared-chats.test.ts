import { beforeEach, describe, expect, it, jest } from '@jest/globals'

import { clearedUntilKnown, forgetClearedChats, markChatCleared, readClearedUntil } from './cleared-chats'

const ALICE = 'a'.repeat(64)
const BOB = 'b'.repeat(64)
const CAROL = 'c'.repeat(64)

/** The phone's secure store in the test, and the people it keeps contacts for. */
const mockPhone = { contacts: {} as Record<string, unknown>, secure: new Map<string, string>() }

jest.mock('expo-secure-store', () => ({
  deleteItemAsync: async (key: string) => {
    mockPhone.secure.delete(key)
  },
  getItemAsync: async (key: string) => mockPhone.secure.get(key) ?? null,
  setItemAsync: async (key: string, value: string) => {
    mockPhone.secure.set(key, value)
  },
}))
jest.mock('@/features/chats/data-access/chat-directory', () => ({
  $contacts: { get: () => mockPhone.contacts },
  loadContacts: async () => undefined,
}))

const index = () => JSON.parse(mockPhone.secure.get('chats.cleared-index') ?? '[]') as string[]

describe('the marks of cleared chats', () => {
  beforeEach(() => {
    mockPhone.contacts = {}
    mockPhone.secure = new Map([['chats.contacts', '{"contacts":[]}']])
  })

  it('keeps the time a chat was cleared up to, and notes the chat in the index', async () => {
    await expect(readClearedUntil(ALICE)).resolves.toBe(0)
    await markChatCleared(ALICE, 1_700_000_000_000)
    await expect(readClearedUntil(ALICE)).resolves.toBe(1_700_000_000_000)
    expect(index()).toEqual([ALICE])
  })

  it('notes two chats cleared at the same moment', async () => {
    await Promise.all([markChatCleared(ALICE, 1), markChatCleared(BOB, 2)])
    expect(index().sort()).toEqual([ALICE, BOB])
  })

  it('adds a mark made before the index existed once the chat is opened', async () => {
    mockPhone.secure.set(`chats.cleared.${CAROL}`, '42')
    await expect(readClearedUntil(CAROL)).resolves.toBe(42)
    await forgetClearedChats([])
    expect(mockPhone.secure.has(`chats.cleared.${CAROL}`)).toBe(false)
  })

  it('goes at account deletion even when the messaging session did not open', async () => {
    await markChatCleared(ALICE, 1)
    // An old mark of a person still in the contacts, from before the index.
    mockPhone.secure.set(`chats.cleared.${BOB}`, '2')
    mockPhone.contacts = { [BOB]: { inboxId: BOB } }

    await forgetClearedChats([])
    expect([...mockPhone.secure.keys()]).toEqual(['chats.contacts'])
  })

  it('is known without the secure store once read, so a chat opened again shows at once', async () => {
    const DAN = 'd'.repeat(64)
    expect(clearedUntilKnown(DAN)).toBeNull()
    mockPhone.secure.set(`chats.cleared.${DAN}`, '7')
    await readClearedUntil(DAN)
    mockPhone.secure.delete(`chats.cleared.${DAN}`)
    expect(clearedUntilKnown(DAN)).toBe(7)
    await expect(readClearedUntil(DAN)).resolves.toBe(7)
    await markChatCleared(DAN, 9)
    expect(clearedUntilKnown(DAN)).toBe(9)
    await forgetClearedChats([])
    expect(clearedUntilKnown(DAN)).toBeNull()
  })

  it('also goes for every chat the session named', async () => {
    mockPhone.secure.set(`chats.cleared.${CAROL}`, '3')
    await forgetClearedChats([CAROL])
    expect(mockPhone.secure.has(`chats.cleared.${CAROL}`)).toBe(false)
  })
})
