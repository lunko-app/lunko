import { beforeEach, describe, expect, it, jest } from '@jest/globals'

import type { ChatSummary } from '@/adapters/messaging/xmtp'
import type { AccountProfile } from '@/features/account/util/profile'
import { saveMyName } from '@/features/chats/data-access/chat-directory'
import { nameLink } from '@/features/chats/util/display-name'

// "Name for friends" in the Menu: saving keeps the new name and sends it to my chats at once (T-216).

const mockStore = new Map<string, string>()
jest.mock('expo-secure-store', () => ({
  deleteItemAsync: async (key: string) => void mockStore.delete(key),
  getItemAsync: async (key: string) => mockStore.get(key) ?? null,
  setItemAsync: async (key: string, value: string) => void mockStore.set(key, value),
}))
jest.mock('nanostores', () => ({
  atom: <T>(initial: T) => {
    let value = initial
    return { get: () => value, set: (next: T) => void (value = next) }
  },
}))

jest.mock('@/core/config', () => ({
  MIA_INBOX: 'c'.repeat(64),
  MIA_INBOXES: new Set(['c'.repeat(64)]),
  XMTP_TEST_BOT: undefined,
}))

type AccountState = { status: 'ready'; profile: AccountProfile } | { status: 'new' }
const mockAccount: { state: AccountState } = { state: { status: 'new' } }
jest.mock('@/features/account/data-access/account-store', () => ({
  $account: { get: () => mockAccount.state },
  saveAccount: async (profile: AccountProfile) => {
    mockAccount.state = { profile, status: 'ready' }
  },
}))
jest.mock('@/features/account/data-access/edge-account', () => ({
  checkInboxOf: async () => 'bound',
  EdgeBusyError: class EdgeBusyError extends Error {},
}))

const OLENA = 'a'.repeat(64)
const mockChat = (peerInboxId: string, consent: ChatSummary['consent']): ChatSummary => ({
  consent,
  createdAt: new Date(0),
  last: null,
  peerInboxId,
})
const mockSent: { to: string; text: string }[] = []
jest.mock('@/features/messaging/data-access/shared-messaging', () => ({
  openSharedMessaging: async () => ({
    // A friend, a stranger's request and Mia.
    chats: async () => [
      mockChat('a'.repeat(64), 'allowed'),
      mockChat('b'.repeat(64), 'unknown'),
      mockChat('c'.repeat(64), 'allowed'),
    ],
    sendText: async (to: string, text: string) => {
      mockSent.push({ text, to })
      return `${mockSent.length}`
    },
  }),
}))

describe('saving my name for friends', () => {
  beforeEach(() => {
    mockStore.clear()
    mockSent.length = 0
    mockAccount.state = { profile: { displayName: 'olena_k', handle: 'olena_k', language: 'uk' }, status: 'ready' }
  })

  it('keeps the new name and sends it to the chats I accepted, never a request or Mia', async () => {
    await saveMyName('Olena')
    expect(mockAccount.state).toMatchObject({ profile: { displayName: 'Olena', handle: 'olena_k' } })
    expect(mockSent).toEqual([{ text: nameLink('Olena'), to: OLENA }])
  })

  it('sends a changed name again, and an emptied one takes it back', async () => {
    await saveMyName('Olena')
    await saveMyName('Olena K.')
    await saveMyName('')
    expect(mockSent.map((sent) => sent.text)).toEqual([nameLink('Olena'), nameLink('Olena K.'), nameLink('')])
  })
})
