import { describe, expect, it } from '@jest/globals'
import { address, getAddressEncoder, getBase64Decoder } from '@solana/kit'

import type { WalletChallenge } from '@/features/account/data-access/edge-account'
import {
  type ChallengeWalletSession,
  runSignWalletChallenge,
  signInMessageText,
} from '@/features/wallet/util/sign-wallet-challenge-core'

const SAMPLE_ADDRESS = address('11111111111111111111111111111111')
const SAMPLE_ADDRESS_B64 = getBase64Decoder().decode(new Uint8Array(getAddressEncoder().encode(SAMPLE_ADDRESS)))
const IDENTITY = { icon: 'brand/lunko-apple-touch-icon-180.png', name: 'LUNKO', uri: 'https://lunko.app' }
const CHALLENGE: WalletChallenge = {
  chainId: 'solana:mainnet',
  domain: 'lunko.app',
  expirationTime: '2026-12-11T16:10:00.000Z',
  issuedAt: '2026-12-11T16:00:00.000Z',
  nonce: '1797005400' + 'ab'.repeat(16) + 'cd'.repeat(16),
  statement: 'Verify Seeker for @halyna on LUNKO. This is a signature, not a transfer.',
  uri: 'https://lunko.app',
  version: '1',
}

const NOW = Date.parse('2026-12-11T16:01:00.000Z')

describe('runSignWalletChallenge', () => {
  it('uses native authorize sign_in_payload when the wallet advertises solana:signInWithSolana', async () => {
    const text = signInMessageText(CHALLENGE, SAMPLE_ADDRESS)
    const textB64 = getBase64Decoder().decode(new TextEncoder().encode(text))
    const sigBytes = new Uint8Array(64).fill(7)
    const sigB64 = getBase64Decoder().decode(sigBytes)
    const calls: string[] = []

    const session: ChallengeWalletSession = {
      authorize: async (params) => {
        calls.push(params.sign_in_payload ? 'authorize:siws' : 'authorize:plain')
        return {
          accounts: [{ address: SAMPLE_ADDRESS_B64, label: 'Seeker' }],
          auth_token: 'tok-native',
          sign_in_result: {
            address: SAMPLE_ADDRESS_B64,
            signature: sigB64,
            signed_message: textB64,
          },
        }
      },
      getCapabilities: async () => ({ features: ['solana:signTransactions', 'solana:signInWithSolana'] }),
      signMessages: async () => {
        calls.push('signMessages')
        return []
      },
    }

    const signed = await runSignWalletChallenge(session, IDENTITY, CHALLENGE, { now: NOW })

    expect(calls).toEqual(['authorize:siws'])
    expect(signed.address).toBe(SAMPLE_ADDRESS)
    expect(new TextDecoder().decode(signed.signedMessage)).toBe(text)
    expect(signed.signature).toEqual(sigBytes)
    expect(signed.authorization.authToken).toBe('tok-native')
  })

  it('falls back to clean authorize + signMessages without sign_in_payload for legacy MWA 1.0 wallets', async () => {
    const sigBytes = new Uint8Array(64).fill(9)
    let authorizedWithPayload = false
    let signedMessagePayload: Uint8Array | undefined

    const session: ChallengeWalletSession = {
      authorize: async (params) => {
        authorizedWithPayload = params.sign_in_payload !== undefined
        return {
          accounts: [{ address: SAMPLE_ADDRESS_B64 }],
          auth_token: 'tok-legacy',
        }
      },
      getCapabilities: async () => {
        throw new Error('METHOD_NOT_FOUND')
      },
      signMessages: async ({ payloads }) => {
        signedMessagePayload = payloads[0]
        const out = new Uint8Array((payloads[0]?.length ?? 0) + 64)
        if (payloads[0]) out.set(payloads[0], 0)
        out.set(sigBytes, payloads[0]?.length ?? 0)
        return [out]
      },
    }

    const signed = await runSignWalletChallenge(session, IDENTITY, CHALLENGE, { now: NOW })

    expect(authorizedWithPayload).toBe(false)
    expect(new TextDecoder().decode(signedMessagePayload)).toBe(signInMessageText(CHALLENGE, SAMPLE_ADDRESS))
    expect(new TextDecoder().decode(signed.signedMessage)).toBe(signInMessageText(CHALLENGE, SAMPLE_ADDRESS))
    expect(signed.signature).toEqual(sigBytes)
    expect(signed.address).toBe(SAMPLE_ADDRESS)
  })
})
