import { describe, expect, it } from '@jest/globals'

import {
  codeToShow,
  findInvite,
  FOUND_CODE,
  helloLink,
  inviteFromFields,
  inviteLink,
  invitePageLanguage,
  invitePath,
  inviteUrl,
  isFoundHello,
  liveCodes,
  newInviteCode,
  readHello,
  readInvite,
  sameInvite,
  scanMark,
  scannedJustNow,
  whatsAppNumber,
} from '@/features/chats/util/invite'

const INBOX = 'a'.repeat(32) + '0123456789abcdef'.repeat(2)
const CODE = '00ff11ee22dd33cc'

describe('the hello of a chat started by a search', () => {
  it('is a hello like any other, with a code no invite has', () => {
    const hello = helloLink({ code: FOUND_CODE, handle: 'bohdan' })
    expect(readHello(hello)).toEqual({ code: FOUND_CODE, handle: 'bohdan' })
    expect(isFoundHello(hello)).toBe(true)
    expect(isFoundHello(helloLink({ code: CODE, handle: 'bohdan' }))).toBe(false)
    expect(isFoundHello('hi there')).toBe(false)
  })

  it('is never a code a phone makes for an invite', () => {
    const zero = newInviteCode((bytes) => bytes.fill(0))
    // Only eight zero bytes would make it, which a random source does not give.
    expect(zero).toBe(FOUND_CODE)
    expect(newInviteCode((bytes) => bytes.fill(7))).not.toBe(FOUND_CODE)
  })
})

describe('invite links', () => {
  it('reads back what it writes', () => {
    const invite = { code: CODE, handle: 'anna_k', inboxId: INBOX }
    expect(inviteLink(invite)).toBe(`lunko://chats/invite?h=anna_k&i=${INBOX}&c=${CODE}`)
    expect(readInvite(inviteLink(invite))).toEqual(invite)
  })

  it('takes a name in capitals or with an @, and spaces around the link', () => {
    expect(readInvite(`  lunko://chats/invite?h=%40Anna_K&i=${INBOX}&c=${CODE}\n`)).toEqual({
      code: CODE,
      handle: 'anna_k',
      inboxId: INBOX,
    })
  })

  it('refuses anything that is not our own invite link', () => {
    expect(readInvite(`https://lunko.app/chats/invite?h=anna_k&i=${INBOX}&c=${CODE}`)).toBeNull()
    expect(readInvite(`lunko://chats/invite?h=an&i=${INBOX}&c=${CODE}`)).toBeNull()
    expect(readInvite(`lunko://chats/invite?h=anna_k&i=${INBOX.slice(1)}&c=${CODE}`)).toBeNull()
    expect(readInvite(`lunko://chats/invite?h=anna_k&i=${INBOX}&c=xyz`)).toBeNull()
    expect(readInvite(`lunko://chats/invite?h=anna_k&i=${INBOX}`)).toBeNull()
    expect(readInvite('So11111111111111111111111111111111111111112')).toBeNull()
  })

  it('keeps the first value when a field repeats, so a second one cannot swap the name', () => {
    expect(readInvite(`lunko://chats/invite?h=anna_k&h=mia_demo&i=${INBOX}&c=${CODE}`)?.handle).toBe('anna_k')
  })

  it('reads route parameters, including arrays', () => {
    expect(inviteFromFields({ c: [CODE], h: ['anna_k'], i: [INBOX] })).toEqual({
      code: CODE,
      handle: 'anna_k',
      inboxId: INBOX,
    })
    expect(inviteFromFields({ c: CODE, h: 'anna_k' })).toBeNull()
  })
})

describe('invite web links', () => {
  const INVITE = { code: CODE, handle: 'anna_k', inboxId: INBOX }

  it('is a lunko.app page in the inviter’s language, with everything that opens the chat after #', () => {
    const url = inviteUrl(INVITE, 'uk')
    expect(url).toMatch(/^https:\/\/lunko\.app\/i\/uk\/#anna_k\.[A-Za-z0-9_-]{54}$/)
    expect(url.length).toBeLessThanOrEqual(90)
    expect(readInvite(url)).toEqual(INVITE)
  })

  it('speaks English where the page does not speak the inviter’s language', () => {
    expect(inviteUrl(INVITE, 'ja').startsWith('https://lunko.app/i/en/#')).toBe(true)
    expect(invitePageLanguage('pt-BR')).toBe('pt')
    expect(invitePageLanguage('UK')).toBe('uk')
  })

  it('carries every byte value', () => {
    for (const [inboxId, code] of [
      ['f'.repeat(64), '0'.repeat(16)],
      ['0'.repeat(64), 'f'.repeat(16)],
      [
        Array.from({ length: 32 }, (_, index) => ((index * 37 + 11) & 255).toString(16).padStart(2, '0')).join(''),
        '0123456789abcdef',
      ],
    ]) {
      const invite = { code, handle: 'bohdan', inboxId }
      expect(readInvite(inviteUrl(invite, 'en'))).toEqual(invite)
    }
  })

  it('takes a link without a language, with www, or with the name in capitals', () => {
    const payload = inviteUrl(INVITE, 'en').split('#')[1].split('.')[1]
    expect(readInvite(`https://lunko.app/i/#anna_k.${payload}`)).toEqual(INVITE)
    expect(readInvite(`https://www.lunko.app/i/de/#Anna_K.${payload}`)).toEqual(INVITE)
  })

  it('refuses links that are not exactly ours', () => {
    const url = inviteUrl(INVITE, 'en')
    const payload = url.split('.').pop() ?? ''
    expect(readInvite(url.replace('https:', 'http:'))).toBeNull()
    expect(readInvite(url.replace('lunko.app', 'lunko.app.example.com'))).toBeNull()
    expect(readInvite(url.replace('/i/en/', '/c/en/'))).toBeNull()
    expect(readInvite(url.replace('#', '?'))).toBeNull()
    expect(readInvite(url.slice(0, -1))).toBeNull()
    expect(readInvite(`${url}A`)).toBeNull()
    // The last character holds two bits of the code; the rest must be zero.
    expect(readInvite(url.slice(0, -1) + (payload.endsWith('B') ? 'C' : 'B'))).toBeNull()
    expect(readInvite(url.replace('#anna_k.', '#an.'))).toBeNull()
    expect(readInvite(url.replace('#anna_k.', '#anna-k.'))).toBeNull()
  })

  it('finds the link inside a whole message, in either form', () => {
    const url = inviteUrl(INVITE, 'uk')
    expect(findInvite(`Напиши мені в LUNKO: ${url}`)).toEqual(INVITE)
    expect(findInvite(`look: ${inviteLink(INVITE)} ok`)).toEqual(INVITE)
    expect(findInvite('Напиши мені в LUNKO: https://lunko.app/')).toBeNull()
    expect(findInvite('')).toBeNull()
  })

  it('opens the app’s invite route, and tells two invites apart', () => {
    expect(invitePath(INVITE)).toBe(`/chats/invite?h=anna_k&i=${INBOX}&c=${CODE}`)
    expect(sameInvite(INVITE, { ...INVITE })).toBe(true)
    expect(sameInvite(INVITE, { ...INVITE, code: 'ffffffffffffffff' })).toBe(false)
    expect(sameInvite(INVITE, null)).toBe(false)
  })
})

describe('hello messages', () => {
  it('reads back what it writes', () => {
    expect(readHello(helloLink({ code: CODE, handle: 'bohdan' }))).toEqual({ code: CODE, handle: 'bohdan' })
  })

  it('refuses extra fields and broken values', () => {
    expect(readHello(`lunko://hello?h=bohdan&c=${CODE}&x=1`)).toBeNull()
    expect(readHello(`lunko://hello?h=b&c=${CODE}`)).toBeNull()
    expect(readHello('lunko://hello?h=bohdan&c=nothex')).toBeNull()
    expect(readHello('hello there')).toBeNull()
  })
})

describe('invite codes', () => {
  it('are 16 hexadecimal characters from 8 random bytes', () => {
    const code = newInviteCode((bytes) => {
      bytes.set([0, 1, 2, 3, 250, 251, 252, 255])
      return bytes
    })
    expect(code).toBe('00010203fafbfcff')
  })
})

describe('my invite codes', () => {
  const NOW = 1_765_000_000_000
  const DAY = 24 * 60 * 60 * 1000

  it('shows the same code all day, then a new one', () => {
    const saved = [{ at: NOW - 2 * 60 * 60 * 1000, code: 'aaaaaaaaaaaaaaaa' }]
    expect(codeToShow(saved, NOW)).toBe('aaaaaaaaaaaaaaaa')
    expect(codeToShow(saved, NOW + DAY)).toBeNull()
  })

  it('keeps a code working for seven days, newest first', () => {
    const saved = [
      { at: NOW - 8 * DAY, code: 'cccccccccccccccc' },
      { at: NOW - 6 * DAY, code: 'bbbbbbbbbbbbbbbb' },
      { at: NOW - DAY / 2, code: 'aaaaaaaaaaaaaaaa' },
    ]
    expect(liveCodes(saved, NOW).map((entry) => entry.code)).toEqual(['aaaaaaaaaaaaaaaa', 'bbbbbbbbbbbbbbbb'])
  })

  it('ignores a code dated in the future', () => {
    expect(liveCodes([{ at: NOW + DAY, code: 'aaaaaaaaaaaaaaaa' }], NOW)).toEqual([])
  })
})

describe('invites read by the scanner', () => {
  const NOW = 1_765_000_000_000
  const INVITE = { code: CODE, handle: 'anna_k', inboxId: INBOX }

  it('count as the person’s intent for the same invite, for a minute', () => {
    const mark = scanMark(INVITE, NOW)
    expect(scannedJustNow(mark, INVITE, NOW + 1000)).toBe(true)
    expect(scannedJustNow(mark, INVITE, NOW + 60_000)).toBe(false)
  })

  it('never count for a link from another app or for another invite', () => {
    expect(scannedJustNow(null, INVITE, NOW)).toBe(false)
    const mark = scanMark(INVITE, NOW)
    expect(scannedJustNow(mark, { ...INVITE, handle: 'mallory' }, NOW)).toBe(false)
    expect(scannedJustNow(mark, { ...INVITE, code: 'ffffffffffffffff' }, NOW)).toBe(false)
    expect(scannedJustNow(mark, { ...INVITE, inboxId: 'b'.repeat(64) }, NOW)).toBe(false)
  })
})

describe('a number picked from the contacts', () => {
  it('opens WhatsApp only when written in full with its country code', () => {
    expect(whatsAppNumber('+380 67 123-45-67')).toBe('380671234567')
    expect(whatsAppNumber('0048 601 234 567')).toBe('48601234567')
    expect(whatsAppNumber('(067) 123 45 67')).toBeNull()
    expect(whatsAppNumber('+38')).toBeNull()
    expect(whatsAppNumber('+1234567890123456')).toBeNull()
  })
})
