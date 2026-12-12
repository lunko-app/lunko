import { beforeEach, describe, expect, it, jest } from '@jest/globals'

const mockOpenURL = jest.fn<(url: string) => Promise<void>>()
jest.mock('react-native', () => ({ Linking: { openURL: (url: string) => mockOpenURL(url) } }))

// Loaded after the mock above is in place.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { externalUrl, openExternal } = require('./open-external') as typeof import('./open-external')

describe('openExternal', () => {
  beforeEach(() => {
    mockOpenURL.mockReset()
    mockOpenURL.mockResolvedValue(undefined)
  })

  it('opens a plain https page', async () => {
    for (const url of [
      'https://www.coingecko.com/en/coins/solana',
      'https://lunko.app',
      'https://LUNKO.app/privacy?lang=uk#top',
      'HTTPS://example.org:8443/a',
      'https://xn--80ak6aa92e.com/',
    ]) {
      mockOpenURL.mockClear()
      expect(await openExternal(url)).toBe(true)
      expect(mockOpenURL).toHaveBeenCalledWith(url)
    }
  })

  it('opens nothing that is not an https page', async () => {
    const refused = [
      'http://example.org',
      'javascript:alert(1)',
      'JavaScript:alert(1)',
      'intent://scan#Intent;scheme=zxing;end',
      'lunko://tools/name?n=x',
      'solana:11111111111111111111111111111111?amount=1',
      'file:///sdcard/a.html',
      'data:text/html,<b>x</b>',
      'content://media/external/1',
      'market://details?id=x',
      'mailto:a@example.org',
      '//example.org/a',
      'https:/example.org',
      'https:example.org',
      'https://',
      'https:///path',
      'https://localhost',
      'https://.example.org',
      'https://example..org',
      'https://exa mple.org',
      ' https://example.org',
      'https://example.org/\n',
      'https://example.org\\@evil.example',
      'https://пример.рф',
      'https://example.org:99999/',
      'https://example.org:/',
      'https://example.org:80a/',
      '',
      'not a link',
      `https://example.org/${'a'.repeat(3000)}`,
    ]
    for (const url of refused) expect(await openExternal(url)).toBe(false)
    expect(mockOpenURL).not.toHaveBeenCalled()
  })

  it('opens no address that carries a user name or a password', async () => {
    for (const url of [
      'https://user@example.org',
      'https://user:secret@example.org/a',
      'https://example.org@evil.example',
      'https://:@example.org',
    ]) {
      expect(await openExternal(url)).toBe(false)
    }
    // An `@` after the host is part of the path, not a user part.
    expect(await openExternal('https://example.org/@lunko')).toBe(true)
  })

  it('returns false instead of throwing when the system cannot open the page', async () => {
    mockOpenURL.mockRejectedValue(new Error('no browser'))
    await expect(openExternal('https://example.org')).resolves.toBe(false)
  })

  it('refuses values that are not strings', () => {
    expect(externalUrl(undefined)).toBeNull()
    expect(externalUrl(null)).toBeNull()
    expect(externalUrl(42)).toBeNull()
    expect(externalUrl({ toString: () => 'https://example.org' })).toBeNull()
  })
})
