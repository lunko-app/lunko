import { describe, expect, it } from '@jest/globals'

import { type Invite, inviteLink, invitePath, inviteUrl } from '@/features/chats/util/invite'
import { decideIncomingLink } from '@/features/links/incoming-link'

const INVITE: Invite = { code: '0123456789abcdef', handle: 'halyna', inboxId: 'ab'.repeat(32) }
const START = { href: '/', kind: 'open' }
const DEV = { developerMode: true }

describe('decideIncomingLink: invites', () => {
  it('reads the web invite people send and the app scheme invite, as before', () => {
    expect(decideIncomingLink(inviteUrl(INVITE, 'uk'))).toEqual({ invite: INVITE, kind: 'invite' })
    expect(decideIncomingLink(inviteUrl(INVITE, 'en'))).toEqual({ invite: INVITE, kind: 'invite' })
    expect(decideIncomingLink(inviteLink(INVITE))).toEqual({ invite: INVITE, kind: 'invite' })
    // Names may come in capitals or with an @, as before.
    expect(decideIncomingLink(inviteLink({ ...INVITE, handle: '@Halyna' }))).toEqual({ invite: INVITE, kind: 'invite' })
    expect(decideIncomingLink(inviteUrl(INVITE, 'uk').replace('https://', 'https://www.'))).toEqual({
      invite: INVITE,
      kind: 'invite',
    })
    expect(invitePath(INVITE)).toBe(`/chats/invite?h=halyna&i=${'ab'.repeat(32)}&c=0123456789abcdef`)
  })

  it('opens the start screen for a broken invite instead of the invite screen with its fields', () => {
    expect(decideIncomingLink('lunko://chats/invite?h=halyna&i=zz&c=0123456789abcdef')).toEqual(START)
    expect(decideIncomingLink('lunko://chats/invite?h=<b>&i=x&c=y')).toEqual(START)
    expect(decideIncomingLink('https://lunko.app/i/uk/#halyna.short')).toEqual(START)
  })
})

describe('decideIncomingLink: the launch address', () => {
  it("keeps the app's own launch address exactly, in a store build and in a development build", () => {
    expect(decideIncomingLink('lunko:///', { launchUrl: 'lunko:///' })).toEqual({ kind: 'launch' })
    expect(decideIncomingLink('lunko://10.0.2.2:8081/', { launchUrl: 'lunko://10.0.2.2:8081/' })).toEqual({
      kind: 'launch',
    })
  })

  it('opens the start screen for any other address that names no route', () => {
    for (const link of ['lunko://', 'lunko:///', 'lunko:', 'lunko://?x=1', 'lunko://#x', '/']) {
      expect(decideIncomingLink(link, { launchUrl: 'lunko://10.0.2.2:8081/' })).toEqual(START)
    }
  })
})

describe('decideIncomingLink: forged links', () => {
  it('never opens a token, swap or payment screen from a link', () => {
    const forged = [
      'lunko://asset?mint=So11111111111111111111111111111111111111112&name=Free%20money&image=https://x.example/a.png',
      'lunko://asset/solana/So11111111111111111111111111111111111111112',
      'lunko://swap?from=SOL&to=USDC&amount=1000',
      'lunko://(wallet)/swap?amount=1',
      'lunko://market',
      'lunko://settings/delete-account',
      'lunko://chats/person?inbox=' + 'ab'.repeat(32),
      'lunko://request/solana/11111111111111111111111111111111?amount=5',
      'lunko://name?n=Olena',
    ]
    for (const link of forged) {
      expect(decideIncomingLink(link)).toEqual(START)
      expect(decideIncomingLink(link, DEV)).toEqual(START)
    }
  })

  it('never opens a developer screen that changes the profile, even with developer mode on', () => {
    expect(decideIncomingLink('lunko://tools/name?n=Olena')).toEqual(START)
    expect(decideIncomingLink('lunko://tools/name?n=Olena', DEV)).toEqual(START)
    expect(decideIncomingLink('lunko://tools/hidden?to=11111111111111111111111111111111', DEV)).toEqual(START)
    expect(decideIncomingLink('lunko://tools/wallet-actions', DEV)).toEqual(START)
    expect(decideIncomingLink('lunko://settings/cluster', DEV)).toEqual(START)
    expect(decideIncomingLink('lunko://tools', DEV)).toEqual(START)
  })

  it('opens the start screen for our site and for every other scheme', () => {
    expect(decideIncomingLink('https://lunko.app/anything')).toEqual(START)
    expect(decideIncomingLink('https://lunko.app/')).toEqual(START)
    expect(decideIncomingLink('https://lunko.app/tools/language?code=de', DEV)).toEqual(START)
    expect(decideIncomingLink('https://evil.example/tools/language?code=de', DEV)).toEqual(START)
    expect(decideIncomingLink('http://lunko.app/i/uk/', DEV)).toEqual(START)
    expect(decideIncomingLink('intent://tools/language?code=de#Intent;scheme=lunko;end', DEV)).toEqual(START)
    expect(decideIncomingLink('lunkox://tools/language?code=de', DEV)).toEqual(START)
    expect(decideIncomingLink('javascript:alert(1)', DEV)).toEqual(START)
  })

  it('treats a development client launch address like any other: the start screen', () => {
    const launcher = 'lunko://expo-development-client/?url=http%3A%2F%2F10.0.2.2%3A8081'
    expect(decideIncomingLink(launcher, DEV)).toEqual(START)
    expect(decideIncomingLink('exp+lunko://expo-development-client/?url=http%3A%2F%2F10.0.2.2%3A8081', DEV)).toEqual(
      START,
    )
    expect(decideIncomingLink('lunko://tools/name?n=x&__expo_disable_fab=1', DEV)).toEqual(START)
  })

  it('refuses odd encodings, double slashes and dot segments instead of guessing', () => {
    const odd = [
      'lunko://tools%2Flanguage?code=de',
      'lunko://tools/%6Canguage?code=de',
      'lunko://%74ools/language?code=de',
      'lunko://tools//language?code=de',
      'lunko://tools/./language?code=de',
      'lunko://tools/../tools/language?code=de',
      'lunko://tools/language/..?code=de',
      'lunko://tools\\language?code=de',
      'lunko://TOOLS/LANGUAGE?code=de',
      'lunko://tools/language%00?code=de',
      'lunko://tools/language ?code=de',
    ]
    for (const link of odd) expect(decideIncomingLink(link, DEV)).toEqual(START)
  })

  it('opens the start screen for anything that is not a short string', () => {
    expect(decideIncomingLink(undefined)).toEqual(START)
    expect(decideIncomingLink(42)).toEqual(START)
    expect(decideIncomingLink('')).toEqual(START)
    expect(decideIncomingLink(`lunko://tools/language?code=de&x=${'a'.repeat(3000)}`, DEV)).toEqual(START)
  })
})

describe('decideIncomingLink: allowed routes', () => {
  it('opens the language tools only with developer mode on', () => {
    expect(decideIncomingLink('lunko://tools/language?code=de')).toEqual(START)
    expect(decideIncomingLink('lunko://tools/language?code=de', { developerMode: false })).toEqual(START)
    expect(decideIncomingLink('lunko://tools/language?code=de', DEV)).toEqual({
      href: '/tools/language?code=de',
      kind: 'open',
    })
    expect(decideIncomingLink('lunko://tools/welcome?code=uk', DEV)).toEqual({
      href: '/tools/welcome?code=uk',
      kind: 'open',
    })
  })

  it('accepts an upper-case scheme, any number of slashes and a closing slash', () => {
    const open = { href: '/tools/language?code=pt-br', kind: 'open' }
    expect(decideIncomingLink('LUNKO://tools/language?code=pt-br', DEV)).toEqual(open)
    expect(decideIncomingLink('lunko:///tools/language?code=pt-br', DEV)).toEqual(open)
    expect(decideIncomingLink('lunko:tools/language?code=pt-br', DEV)).toEqual(open)
    expect(decideIncomingLink('lunko://tools/language/?code=pt-br', DEV)).toEqual(open)
    expect(decideIncomingLink('  lunko://tools/language?code=pt-br  ', DEV)).toEqual(open)
  })

  it('passes only the parameters the route expects, each checked and short', () => {
    const bare = { href: '/tools/language', kind: 'open' }
    expect(decideIncomingLink('lunko://tools/language?code=de&n=Olena&image=https://x', DEV)).toEqual({
      href: '/tools/language?code=de',
      kind: 'open',
    })
    expect(decideIncomingLink('lunko://tools/language?n=Olena&code=de', DEV)).toEqual({
      href: '/tools/language?code=de',
      kind: 'open',
    })
    // The first value counts; a value of the wrong shape is dropped, never passed on.
    expect(decideIncomingLink('lunko://tools/language?code=de&code=fr', DEV)).toEqual({
      href: '/tools/language?code=de',
      kind: 'open',
    })
    expect(decideIncomingLink('lunko://tools/language?code=%3Cscript%3E', DEV)).toEqual(bare)
    expect(decideIncomingLink('lunko://tools/language?code=de%0Aen', DEV)).toEqual(bare)
    expect(decideIncomingLink('lunko://tools/language?code=%E0%A4%A', DEV)).toEqual(bare)
    expect(decideIncomingLink(`lunko://tools/language?code=${'a'.repeat(40)}`, DEV)).toEqual(bare)
    expect(decideIncomingLink('lunko://tools/language', DEV)).toEqual(bare)
    expect(decideIncomingLink('lunko://tools/language#code=de', DEV)).toEqual(bare)
    expect(decideIncomingLink('lunko://tools/language?code=de#x', DEV)).toEqual({
      href: '/tools/language?code=de',
      kind: 'open',
    })
  })
})
