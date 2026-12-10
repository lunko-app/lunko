import { beforeEach, describe, expect, it, jest } from '@jest/globals'

import type { Invite } from '@/features/chats/util/invite'

// An invite tapped before sign-in waits on the phone for seven days, then goes (T-212).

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

const MARTA: Invite = { code: '0123456789abcdef', handle: 'marta', inboxId: 'a'.repeat(64) }
const OLEH: Invite = { code: 'fedcba9876543210', handle: 'oleh', inboxId: 'b'.repeat(64) }
const DAY = 24 * 60 * 60 * 1000

type PendingInvite = typeof import('@/features/chats/data-access/pending-invite')

/** The module as a new start of the app finds it: nothing in memory, the secure store as it was. */
function freshModule(): PendingInvite {
  let loaded: PendingInvite | undefined
  jest.isolateModules(() => {
    // A fresh copy of the module needs a synchronous load inside the isolated registry.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    loaded = require('@/features/chats/data-access/pending-invite') as PendingInvite
  })
  return loaded!
}

const settled = () => new Promise((resolve) => setTimeout(resolve, 0))

describe('an invite before sign-in', () => {
  beforeEach(() => mockStore.clear())

  it('survives a restart of the app', async () => {
    const first = freshModule()
    first.rememberInvite(MARTA, 1_000)
    await settled()
    const second = freshModule()
    await second.loadPendingInvite(1_000 + DAY)
    expect(second.$pendingInvite.get()).toEqual(MARTA)
  })

  it('goes after seven days, and from the future', async () => {
    const first = freshModule()
    first.rememberInvite(MARTA, 10 * DAY)
    await settled()
    const late = freshModule()
    await late.loadPendingInvite(17 * DAY)
    expect(late.$pendingInvite.get()).toBeNull()

    first.rememberInvite(MARTA, 10 * DAY)
    await settled()
    const early = freshModule()
    await early.loadPendingInvite(9 * DAY)
    expect(early.$pendingInvite.get()).toBeNull()
  })

  it('is forgotten once its chat opened, but another invite that came since stays', async () => {
    const pending = freshModule()
    pending.rememberInvite(OLEH, 1_000)
    pending.forgetPendingInvite(MARTA)
    expect(pending.$pendingInvite.get()).toEqual(OLEH)
    pending.forgetPendingInvite(OLEH)
    await settled()
    expect(pending.$pendingInvite.get()).toBeNull()
    expect(mockStore.size).toBe(0)
  })

  it('leaves nothing after the account is deleted', async () => {
    const pending = freshModule()
    pending.rememberInvite(MARTA, 1_000)
    pending.answerInviteQuestion()
    await settled()
    await pending.forgetInvitesOnDevice()
    expect(mockStore.size).toBe(0)
    expect(await pending.inviteQuestionAnswered()).toBe(false)
  })
})
