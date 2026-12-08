import { describe, expect, it } from '@jest/globals'

import {
  codeToShow,
  helloLink,
  inviteFromFields,
  inviteLink,
  liveCodes,
  newInviteCode,
  readHello,
  readInvite,
  scanMark,
  scannedJustNow,
} from '@/features/chats/util/invite'

const INBOX = 'a'.repeat(32) + '0123456789abcdef'.repeat(2)
const CODE = '00ff11ee22dd33cc'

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
