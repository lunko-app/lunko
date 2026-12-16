import { beforeEach, describe, expect, it, jest } from '@jest/globals'

import type { ChatSummary, MessagingSession, MessagingText } from '@/adapters/messaging/xmtp'

import { $chatList, applyNewText, decideRequest, forgetChatsOnDevice, refreshChats } from './chat-directory'
import { $outbox, sendFromOutbox } from './outbox'
import { keepShownTexts, shownTexts } from './shown-chats'

const PEER = 'a'.repeat(64)

/** What the fake session's reads return, and how many reads ran. */
const mockReads = {
  count: 0,
  gate: null as Promise<void> | null,
  last: 'old',
  failDelete: false,
  consents: [] as string[],
}

const text = (words: string, at: number): MessagingText => ({
  conversationId: 'c',
  fromMe: false,
  id: words,
  peerInboxId: PEER,
  senderInboxId: PEER,
  sentAt: new Date(at),
  text: words,
})

function mockSession(): MessagingSession {
  return {
    async chats(): Promise<ChatSummary[]> {
      mockReads.count += 1
      const last = mockReads.last
      if (mockReads.gate) await mockReads.gate
      return [{ consent: 'allowed', createdAt: new Date(0), last: text(last, 1_000), peerInboxId: PEER }]
    },
    history: async () => [],
    inboxId: 'me',
    async setConsent(_peer: string, state: string) {
      mockReads.consents.push(state)
    },
  } as unknown as MessagingSession
}

jest.mock('expo-secure-store', () => ({
  deleteItemAsync: async () => {
    if (mockReads.failDelete) throw new Error('keystore busy')
  },
  getItemAsync: async () => null,
  setItemAsync: async () => undefined,
}))
jest.mock('@/core/config', () => ({ MIA_INBOX: undefined, MIA_INBOXES: new Set(), XMTP_TEST_BOT: undefined }))
jest.mock('@/features/account/data-access/account-store', () => {
  const { atom } = jest.requireActual<typeof import('nanostores')>('nanostores')
  return { $account: atom({ status: 'none' }), saveAccount: async () => undefined }
})
jest.mock('@/features/account/data-access/edge-account', () => ({
  checkInboxOf: async () => null,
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

describe('the list of chats', () => {
  beforeEach(() => {
    mockReads.count = 0
    mockReads.gate = null
    mockReads.last = 'old'
    mockReads.failDelete = false
    mockReads.consents = []
  })

  it('closes a deleted request once the choice is taken, while an accepted one waits for the list', async () => {
    let open = () => undefined as void
    mockReads.gate = new Promise<void>((resolve) => {
      open = resolve
    })
    let deleted = false
    void decideRequest(PEER, false).then(() => {
      deleted = true
    })
    await settle()
    expect(mockReads.consents).toEqual(['denied'])
    expect(deleted).toBe(true)
    let accepted = false
    void decideRequest(PEER, true).then(() => {
      accepted = true
    })
    await settle()
    expect(mockReads.consents).toEqual(['denied', 'allowed'])
    expect(accepted).toBe(false)
    mockReads.gate = null
    open()
    await settle()
    expect(accepted).toBe(true)
  })

  it('reads once more when a new text came while a full read ran, so the row never goes back', async () => {
    await refreshChats()
    const first = mockReads.count
    // A full read starts and has read the chats before the new text came.
    let open = () => undefined as void
    mockReads.gate = new Promise<void>((resolve) => {
      open = resolve
    })
    const running = refreshChats()
    await settle()
    expect(applyNewText(text('new', 2_000))).toBe(true)
    mockReads.last = 'new'
    mockReads.gate = null
    open()
    await running
    await settle()
    expect(mockReads.count).toBeGreaterThan(first + 1)
    const list = $chatList.get()
    expect(list.status === 'ready' ? list.chats[0]?.last?.text : null).toBe('new')
  })

  it('wipes what memory holds first, even when a later step of the deletion fails', async () => {
    jest.useFakeTimers()
    keepShownTexts(PEER, [text('private', 1_000)])
    void sendFromOutbox(PEER, 'waiting', () => new Promise(() => {}))
    mockReads.failDelete = true
    await expect(forgetChatsOnDevice()).rejects.toThrow('keystore busy')
    expect(shownTexts(PEER)).toEqual([])
    expect($outbox.get().size).toBe(0)
    expect($chatList.get().status).toBe('loading')
    jest.useRealTimers()
  })
})
