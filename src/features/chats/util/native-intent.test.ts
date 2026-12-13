import { beforeEach, describe, expect, it, jest } from '@jest/globals'

import { type Invite, inviteUrl } from '@/features/chats/util/invite'

// Where a link from another app lands (src/app/+native-intent.tsx): the invite screen when the person has an
// account, the start screen with the invite kept for after sign-in when not, the app's own launch address as it is,
// and the start screen for every other link.

let mockStatus = 'ready'
const mockRemembered: Invite[] = []
jest.mock('@/features/account/data-access/account-store', () => ({
  $account: { get: () => ({ status: mockStatus }) },
  loadAccount: async () => undefined,
}))
// The launch address the router builds when nothing opened the app: `lunko:///` in a release build, the
// development server's address in a development build.
let mockLaunchUrl = 'lunko:///'
jest.mock('expo-linking', () => ({ createURL: () => mockLaunchUrl }))
let mockDeveloperMode = false
jest.mock('@/features/dev/dev-mode', () => ({
  $developerMode: { get: () => mockDeveloperMode },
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
    mockDeveloperMode = false
    mockLaunchUrl = 'lunko:///'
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

  it('opens the start screen for every other link of the app', async () => {
    expect(await land('lunko://chats/qr')).toBe('/')
    expect(await land('lunko://swap?amount=1000', false)).toBe('/')
    expect(await land('lunko://tools/name?n=Olena')).toBe('/')
    expect(await land('lunko://tools/language?code=de')).toBe('/')
  })

  it('opens a language tool from a link only with developer mode on', async () => {
    mockDeveloperMode = true
    expect(await land('lunko://tools/language?code=de&n=Olena')).toBe('/tools/language?code=de')
    expect(await land('lunko://tools/name?n=Olena')).toBe('/')
  })

  it("keeps the app's own launch address, so a normal start lands where it always did", async () => {
    expect(await land('lunko:///')).toBe('lunko:///')
    mockLaunchUrl = 'lunko://10.0.2.2:8081/'
    expect(await land('lunko://10.0.2.2:8081/')).toBe('lunko://10.0.2.2:8081/')
    expect(await land('lunko://10.0.2.2:8082/')).toBe('/')
  })
})
