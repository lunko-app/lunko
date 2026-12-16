import { describe, expect, it, jest } from '@jest/globals'

import { isFoundHello, readHello } from '@/features/chats/util/invite'

import { newDeviceHello } from './new-device-hello'

const mockAccount: { state: { status: string; profile?: { handle: string } } } = {
  state: { profile: { handle: 'taras_k' }, status: 'ready' },
}

jest.mock('@/core/config', () => ({
  MIA_INBOX: 'inbox-mia',
  MIA_INBOXES: new Set(['inbox-mia', 'inbox-mia-hosted']),
  XMTP_TEST_BOT: 'inbox-test-bot',
}))
jest.mock('@/features/account/data-access/account-store', () => ({ $account: { get: () => mockAccount.state } }))

describe('the hello a new device of a person gets first', () => {
  it("is a search's hello with this account's @name: it shows nothing and accepts no chat", () => {
    const hello = newDeviceHello('inbox-marta')

    expect(hello).not.toBeNull()
    expect(readHello(hello ?? '')?.handle).toBe('taras_k')
    expect(isFoundHello(hello ?? '')).toBe(true)
  })

  it('gives a bot no @name', () => {
    for (const bot of ['inbox-mia', 'inbox-mia-hosted', 'inbox-test-bot']) expect(newDeviceHello(bot)).toBeNull()
  })

  it('gives nothing before the account is ready', () => {
    mockAccount.state = { status: 'loading' }
    expect(newDeviceHello('inbox-marta')).toBeNull()
    mockAccount.state = { profile: { handle: 'taras_k' }, status: 'ready' }
  })
})
