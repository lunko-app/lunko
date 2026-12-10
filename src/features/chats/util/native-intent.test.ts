import { beforeEach, describe, expect, it, jest } from '@jest/globals'

import { type Invite, inviteUrl } from '@/features/chats/util/invite'

// Where a link from another app lands (src/app/+native-intent.tsx, T-212): the invite screen when the person has an
// account, the start screen with the invite kept for after sign-in when not, and never a page we do not have.

let mockStatus = 'ready'
const mockRemembered: Invite[] = []
jest.mock('@/features/account/data-access/account-store', () => ({
  $account: { get: () => ({ status: mockStatus }) },
  loadAccount: async () => undefined,
}))
jest.mock('@/features/chats/data-access/pending-invite', () => ({
  rememberInvite: (invite: Invite) => void mockRemembered.push(invite),
}))

const MARTA: Invite = { code: '0123456789abcdef', handle: 'marta', inboxId: 'c'.repeat(64) }
const SCREEN = `/chats/invite?h=marta&i=${'c'.repeat(64)}&c=0123456789abcdef`

// Loaded after the mocks above are in place.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { redirectSystemPath } = require('@/app/+native-intent') as typeof import('@/app/+native-intent')

function land(path: string, initial = true): Promise<string> {
  return redirectSystemPath({ initial, path })
}

describe('a link from another app', () => {
  beforeEach(() => {
    mockStatus = 'ready'
    mockRemembered.length = 0
  })

  it('opens the invite screen when the person has an account', async () => {
    expect(await land(inviteUrl(MARTA, 'uk'))).toBe(SCREEN)
    expect(await land(`lunko://chats/invite?h=marta&i=${'c'.repeat(64)}&c=0123456789abcdef`, false)).toBe(SCREEN)
    expect(mockRemembered).toHaveLength(0)
  })

  it('keeps the invite for after sign-in when there is no account yet', async () => {
    mockStatus = 'new'
    expect(await land(inviteUrl(MARTA, 'en'))).toBe('/')
    expect(mockRemembered).toEqual([MARTA])
  })

  it('goes to the start for a broken invite or another page of our site', async () => {
    expect(await land('https://lunko.app/i/uk/#marta.broken')).toBe('/')
    expect(await land('https://lunko.app/faq/')).toBe('/')
    expect(mockRemembered).toHaveLength(0)
  })

  it('leaves every other link of the app as it is', async () => {
    expect(await land('lunko://chats/qr')).toBe('lunko://chats/qr')
  })
})
