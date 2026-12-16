import { describe, expect, it } from '@jest/globals'

import {
  decodeLinkQr,
  encodeLinkQr,
  LINK_TTL_MS,
  linkMac,
  linkTextInbox,
  type LinkQr,
  sameMac,
} from '@/features/account/util/link-qr'

const NOW = Date.parse('2026-12-16T12:00:00Z')
const ADDRESS = '0x' + 'ab'.repeat(20)
const INBOX = 'cd'.repeat(32)
const qr: LinkQr = {
  address: ADDRESS,
  edgeKey: 'ef'.repeat(32),
  expiresAt: NOW + LINK_TTL_MS,
  secret: new Uint8Array(32).fill(7),
  type: 'android',
}
const text = (inbox = INBOX, address = ADDRESS, actions = ['- Link address to inbox', `  (Address: ${address})`]) =>
  [
    'XMTP : Authenticate to inbox',
    '',
    `Inbox ID: ${inbox}`,
    'Current time: 2026-12-16T12:00:00Z',
    '',
    ...actions,
    '',
    'For more info: https://xmtp.org/signatures',
  ].join('\n')

describe('the QR a new device shows', () => {
  it('reads back what it carries, to the second', () => {
    const read = decodeLinkQr(encodeLinkQr(qr), NOW)
    expect(read).toEqual({ ...qr, expiresAt: Math.floor(qr.expiresAt / 1000) * 1000 })
  })

  it('is expired after its two minutes and refused when it claims to live longer', () => {
    expect(decodeLinkQr(encodeLinkQr(qr), NOW + LINK_TTL_MS + 1000)).toBe('expired')
    expect(decodeLinkQr(encodeLinkQr({ ...qr, expiresAt: NOW + 10 * 60_000 }), NOW)).toBeNull()
  })

  it('refuses anything that is not a LUNKO link QR: a link, free text for the kind, a bad key', () => {
    expect(decodeLinkQr('https://lunko.app/link', NOW)).toBeNull()
    expect(decodeLinkQr(encodeLinkQr(qr).replace(':android:', ':Your bank:'), NOW)).toBeNull()
    expect(decodeLinkQr(encodeLinkQr(qr).replace(qr.edgeKey, 'zz'), NOW)).toBeNull()
    expect(decodeLinkQr(encodeLinkQr(qr) + ':extra', NOW)).toBeNull()
  })
})

describe('the text the new device signs', () => {
  it('is taken only when it links this device’s own address alone, and names its inbox', () => {
    expect(linkTextInbox(text(), ADDRESS)).toBe(INBOX)
    expect(linkTextInbox(text(INBOX, '0x' + '99'.repeat(20)), ADDRESS)).toBeNull()
    expect(linkTextInbox(text().replace('XMTP : Authenticate to inbox', 'Sign in'), ADDRESS)).toBeNull()
    expect(
      linkTextInbox(
        text(INBOX, ADDRESS, [
          '- Link address to inbox',
          `  (Address: ${ADDRESS})`,
          '- Change recovery address',
          '  (Address: 0x' + '99'.repeat(20) + ')',
        ]),
        ADDRESS,
      ),
    ).toBeNull()
  })

  it('travels with an HMAC that only the QR’s secret makes', () => {
    const mac = linkMac(qr.secret, text())
    expect(sameMac(mac, linkMac(qr.secret, text()))).toBe(true)
    expect(sameMac(mac, linkMac(new Uint8Array(32).fill(8), text()))).toBe(false)
    expect(sameMac(mac, linkMac(qr.secret, text('ee'.repeat(32))))).toBe(false)
  })
})
