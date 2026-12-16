import { beforeEach, describe, expect, it, jest } from '@jest/globals'

import type { ChatSummary, MessagingSession, MessagingText } from '@/adapters/messaging/xmtp'
import { FOUND_CODE, helloLink } from '@/features/chats/util/invite'

import { $chatList, $contacts, refreshChats, rememberFound } from './chat-directory'

// A chat started by a search by exact @name: its hello carries a code no invite has, so the chat stays in
// the found person's Requests, says nothing in the list, and the searcher's name goes to Edge like any
// hello's. The searcher's phone keeps the found name as confirmed: Edge answered with the inbox because
// the name is bound to it.

const SEARCHER = 'b'.repeat(64)
const FOUND = 'c'.repeat(64)
/** Someone whose hello claims an @name that is not theirs. */
const PRETENDER = 'd'.repeat(64)
/** The @name Edge binds to no one who claims it here. */
const FORGED = 'forged_k'
let mockPeer = SEARCHER

const mockStore = new Map<string, string>()
const mockConsent: string[] = []
const mockChecked: string[] = []

const hello = (handle: string, code: string): MessagingText => ({
  conversationId: 'c',
  fromMe: false,
  id: 'hello',
  peerInboxId: mockPeer,
  senderInboxId: mockPeer,
  sentAt: new Date(1_000),
  text: helloLink({ code, handle }),
})

let mockTexts: MessagingText[] = []

function mockSession(): MessagingSession {
  return {
    async chats(): Promise<ChatSummary[]> {
      return [{ consent: 'unknown', createdAt: new Date(0), last: mockTexts[0] ?? null, peerInboxId: mockPeer }]
    },
    history: async () => mockTexts,
    inboxId: 'me',
    setConsent: async (inboxId: string, consent: string) => {
      mockConsent.push(`${inboxId}:${consent}`)
    },
  } as unknown as MessagingSession
}

jest.mock('expo-secure-store', () => ({
  deleteItemAsync: async (key: string) => {
    mockStore.delete(key)
  },
  getItemAsync: async (key: string) => mockStore.get(key) ?? null,
  setItemAsync: async (key: string, value: string) => {
    mockStore.set(key, value)
  },
}))
jest.mock('@/core/config', () => ({ MIA_INBOX: undefined, MIA_INBOXES: new Set(), XMTP_TEST_BOT: undefined }))
jest.mock('@/features/account/data-access/account-store', () => {
  const { atom } = jest.requireActual<typeof import('nanostores')>('nanostores')
  return { $account: atom({ status: 'none' }), saveAccount: async () => undefined }
})
jest.mock('@/features/account/data-access/edge-account', () => ({
  checkInboxOf: async (handle: string) => {
    mockChecked.push(handle)
    return handle === 'forged_k' ? 'not_bound' : 'bound'
  },
  EdgeBusyError: class extends Error {},
}))
jest.mock('@/features/chats/data-access/chat-names', () => ({
  forgetSentNames: async () => undefined,
  learnNames: async () => undefined,
  shareMyName: async () => undefined,
}))
jest.mock('@/features/chats/data-access/pending-invite', () => ({ forgetInvitesOnDevice: async () => undefined }))
jest.mock('@/features/messaging/data-access/shared-messaging', () => ({
  openSharedMessaging: async () => mockSession(),
}))

async function settle() {
  for (let i = 0; i < 50; i += 1) await Promise.resolve()
}

describe('a chat started by a search, on the phone of the person found', () => {
  beforeEach(() => {
    mockConsent.length = 0
    mockChecked.length = 0
    // Even a phone that somehow kept the zero code as its own does not take it for an invite.
    mockStore.set('chats.invite-codes', JSON.stringify([{ at: Date.now() - 1_000, code: FOUND_CODE }]))
  })

  it('stays in Requests, says nothing in the list, and asks Edge about the searcher’s name', async () => {
    mockTexts = [hello('anna_k', FOUND_CODE)]
    await refreshChats()
    await settle()

    const list = $chatList.get()
    expect(list.status === 'ready' ? list.requests.map((chat) => chat.peerInboxId) : null).toEqual([SEARCHER])
    expect(list.status === 'ready' ? list.requests[0]?.last : undefined).toBeNull()
    expect(mockConsent).toEqual([])
    expect(mockChecked).toEqual(['anna_k'])
  })

  it('shows no @name a hello claims when Edge does not bind it to the sender', async () => {
    mockPeer = PRETENDER
    mockTexts = [hello(FORGED, FOUND_CODE)]
    try {
      await refreshChats()
      await settle()
    } finally {
      mockPeer = SEARCHER
    }

    expect(mockChecked).toEqual([FORGED])
    expect($contacts.get()[PRETENDER]?.handle).toBeUndefined()
    expect($contacts.get()[PRETENDER]?.refused).toBe(true)
    expect(mockConsent).toEqual([])
  })
})

describe('a person found, on the searcher’s phone', () => {
  it('keeps the found name as confirmed, without asking Edge again', async () => {
    mockChecked.length = 0
    await rememberFound(FOUND, 'bohdan')

    expect($contacts.get()[FOUND]).toMatchObject({ claimed: 'bohdan', handle: 'bohdan', inboxId: FOUND })
    expect(mockChecked).toEqual([])
  })
})
