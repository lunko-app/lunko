import { describe, expect, it } from '@jest/globals'
import { address, getAddressEncoder, getBase64Decoder } from '@solana/kit'

import type { WalletChallenge } from '@/features/account/data-access/edge-account'
import {
  type ChallengeWalletSession,
  checkedSignInText,
  checkWalletChallenge,
  LINK_WALLET_STATEMENT,
  runSignWalletChallenge,
  signInMessageText,
  WalletChallengeRefused,
} from '@/features/wallet/util/sign-wallet-challenge-core'

// What the server builds, taken from its own code: the app must accept it as it is.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const server = require('../../../../server/edge/src/siws.ts') as {
  createWalletChallenge(
    secret: Buffer,
    site: { domain: string; uri: string },
    now: number,
    purpose?: 'bind' | 'seeker' | 'admin',
    binding?: { handle: string; subject: string },
  ): WalletChallenge
}

const SITE = { domain: 'lunko.app', uri: 'https://lunko.app' }
const EXPECTED = { identityUri: 'https://lunko.app' }
const NOW = Date.parse('2026-12-12T10:00:00.000Z')
const SECRET = Buffer.alloc(32, 7)
const ACCOUNT = address('11111111111111111111111111111111')
const ACCOUNT_B64 = getBase64Decoder().decode(new Uint8Array(getAddressEncoder().encode(ACCOUNT)))
const IDENTITY = { name: 'LUNKO', uri: 'https://lunko.app' }

const bind = (now = NOW) => server.createWalletChallenge(SECRET, SITE, now, 'bind')
const refused = (
  challenge: WalletChallenge,
  expected: Parameters<typeof checkWalletChallenge>[1] = { ...EXPECTED, now: NOW },
) => {
  expect(() => checkWalletChallenge(challenge, expected)).toThrow(WalletChallengeRefused)
}

describe('checkWalletChallenge: what the server sends', () => {
  it("accepts the server's wallet link sign-in, with or without the expected statement", () => {
    const challenge = bind()
    expect(challenge.statement).toBe(LINK_WALLET_STATEMENT)
    expect(() => checkWalletChallenge(challenge, { ...EXPECTED, now: NOW })).not.toThrow()
    expect(() =>
      checkWalletChallenge(challenge, { ...EXPECTED, now: NOW, statement: LINK_WALLET_STATEMENT }),
    ).not.toThrow()
    // A phone clock minutes or hours off either way still passes: Edge checks the real times.
    for (const off of [5 * 60_000, 3 * 60 * 60_000, 23 * 60 * 60_000]) {
      expect(() => checkWalletChallenge(challenge, { ...EXPECTED, now: NOW + off })).not.toThrow()
      expect(() => checkWalletChallenge(challenge, { ...EXPECTED, now: NOW - off })).not.toThrow()
    }
  })

  it("accepts the server's Seeker sign-in, which names the @name", () => {
    const challenge = server.createWalletChallenge(SECRET, SITE, NOW, 'seeker', { handle: 'halyna', subject: 'k' })
    expect(() => checkWalletChallenge(challenge, { ...EXPECTED, now: NOW })).not.toThrow()
    // The wallet link asks for its own statement only.
    refused(challenge, { ...EXPECTED, now: NOW, statement: LINK_WALLET_STATEMENT })
  })

  it('builds exactly the eleven lines the server checks', () => {
    const challenge = bind()
    const text = checkedSignInText(challenge, ACCOUNT, { ...EXPECTED, now: NOW })
    expect(text).toBe(signInMessageText(challenge, ACCOUNT))
    expect(text.split('\n')).toHaveLength(11)
    expect(text.startsWith(`lunko.app wants you to sign in with your Solana account:\n${ACCOUNT}\n`)).toBe(true)
  })

  it('takes another identity address from the app config', () => {
    const challenge = server.createWalletChallenge(
      SECRET,
      { domain: 'id.example.org', uri: 'https://id.example.org' },
      NOW,
    )
    expect(() => checkWalletChallenge(challenge, { identityUri: 'https://id.example.org', now: NOW })).not.toThrow()
    refused(challenge)
  })
})

describe('checkWalletChallenge: tampered sign-ins', () => {
  const tampered: [string, (challenge: WalletChallenge) => WalletChallenge][] = [
    ['another domain', (c) => ({ ...c, domain: 'lunko.app.evil.example' })],
    ['a look-alike domain', (c) => ({ ...c, domain: 'lunko.apр' })],
    ['a domain in capitals', (c) => ({ ...c, domain: 'LUNKO.APP' })],
    ['another uri', (c) => ({ ...c, uri: 'https://evil.example' })],
    ['an http uri', (c) => ({ ...c, uri: 'http://lunko.app' })],
    ['a uri with a path', (c) => ({ ...c, uri: 'https://lunko.app/login' })],
    ['devnet', (c) => ({ ...c, chainId: 'solana:devnet' })],
    ['another version', (c) => ({ ...c, version: '2' })],
    ['another statement', (c) => ({ ...c, statement: 'Approve a transfer of 100 SOL.' })],
    [
      'an operator statement',
      (c) => ({ ...c, statement: 'Sign in to the LUNKO operator panel. This is a signature, not a transfer.' }),
    ],
    [
      'an extra line in the statement',
      (c) => ({ ...c, statement: `${c.statement}\nResources:\n- https://evil.example` }),
    ],
    ['an extra line in the nonce', (c) => ({ ...c, nonce: `${c.nonce}\nRequest ID: 1` })],
    ['a line break in the domain', (c) => ({ ...c, domain: 'lunko.app\r' })],
    ['a line separator in the statement', (c) => ({ ...c, statement: `${c.statement}\u2028x` })],
    ['an extra line after the expiry', (c) => ({ ...c, expirationTime: `${c.expirationTime}\nNot Before: x` })],
    ['a nonce with other characters', (c) => ({ ...c, nonce: 'abc-def 123456' })],
    ['a nonce that is too short', (c) => ({ ...c, nonce: 'abc1234' })],
    ['an empty field', (c) => ({ ...c, nonce: '' })],
    ['an issue time days in the past', (c) => ({ ...c, issuedAt: new Date(NOW - 25 * 60 * 60_000).toISOString() })],
    ['an issue time after the expiry', (c) => ({ ...c, issuedAt: new Date(NOW + 11 * 60_000).toISOString() })],
    ['a life of hours', (c) => ({ ...c, expirationTime: new Date(NOW + 3 * 60 * 60_000).toISOString() })],
    ['an expiry already past', (c) => ({ ...c, expirationTime: new Date(NOW - 1000).toISOString() })],
    ['an expiry before the issue time', (c) => ({ ...c, expirationTime: c.issuedAt })],
    ['a time in another format', (c) => ({ ...c, issuedAt: 'Sat, 12 Dec 2026 10:00:00 GMT' })],
  ]
  for (const [name, change] of tampered) {
    it(`refuses ${name}`, () => refused(change(bind())))
  }

  it("refuses a sign-in whose times are more than a day from this phone's clock", () => {
    refused(bind(NOW - 25 * 60 * 60_000))
    refused(bind(), { ...EXPECTED, now: NOW + 25 * 60 * 60_000 })
  })

  it('refuses a field that is not a string', () => {
    refused({ ...bind(), statement: undefined as unknown as string })
  })
})

describe('runSignWalletChallenge with a tampered sign-in', () => {
  function session(calls: string[], signedText?: string): ChallengeWalletSession {
    return {
      authorize: async () => {
        calls.push('authorize')
        return {
          accounts: [{ address: ACCOUNT_B64 }],
          auth_token: 'tok',
          sign_in_result: signedText
            ? {
                address: ACCOUNT_B64,
                signature: getBase64Decoder().decode(new Uint8Array(64).fill(1)),
                signed_message: getBase64Decoder().decode(new TextEncoder().encode(signedText)),
              }
            : undefined,
        }
      },
      getCapabilities: async () => ({ features: signedText ? ['solana:signInWithSolana'] : [] }),
      signMessages: async ({ payloads }) => {
        calls.push('signMessages')
        const out = new Uint8Array(payloads[0].length + 64)
        out.set(payloads[0], 0)
        return [out]
      },
    }
  }

  it('never opens the wallet for a text that is not ours', async () => {
    const calls: string[] = []
    const evil = { ...bind(), domain: 'evil.example' }
    await expect(runSignWalletChallenge(session(calls), IDENTITY, evil, { now: NOW })).rejects.toThrow(
      WalletChallengeRefused,
    )
    await expect(
      runSignWalletChallenge(
        session(calls, 'anything'),
        IDENTITY,
        { ...bind(), chainId: 'solana:devnet' },
        { now: NOW },
      ),
    ).rejects.toThrow(WalletChallengeRefused)
    expect(calls).toEqual([])
  })

  it("signs the server's text in both wallet kinds", async () => {
    const challenge = bind()
    const calls: string[] = []
    const legacy = await runSignWalletChallenge(session(calls), IDENTITY, challenge, { now: NOW })
    expect(new TextDecoder().decode(legacy.signedMessage)).toBe(signInMessageText(challenge, ACCOUNT))
    const native = await runSignWalletChallenge(
      session(calls, signInMessageText(challenge, ACCOUNT)),
      IDENTITY,
      challenge,
      { now: NOW },
    )
    expect(new TextDecoder().decode(native.signedMessage)).toBe(signInMessageText(challenge, ACCOUNT))
    expect(calls).toEqual(['authorize', 'signMessages', 'authorize'])
  })

  it('refuses a result when the wallet signed another text', async () => {
    const challenge = bind()
    const other = signInMessageText({ ...challenge, statement: 'Something else.' }, ACCOUNT)
    await expect(runSignWalletChallenge(session([], other), IDENTITY, challenge, { now: NOW })).rejects.toThrow(
      WalletChallengeRefused,
    )
  })
})
