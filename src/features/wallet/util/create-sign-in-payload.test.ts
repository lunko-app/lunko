import { describe, expect, it, jest } from '@jest/globals'
import type { Account, SolanaClusterId } from '@wallet-ui/react-native-kit'

import { createSignInPayload, SIGN_IN_CHAIN_ID } from './create-sign-in-payload'

// babel-jest hoists this mock above the imports.
jest.mock('expo-constants', () => ({
  __esModule: true,
  default: { expoConfig: { extra: { identityUri: 'https://id.example.org' } } },
}))

const account = { address: 'GgBaCs3NCBuZN12kCJgAW63ydqohFkHEdfdEXBPzLHq' } as unknown as Account
const session = { issuedAt: new Date('2026-12-05T10:00:00.000Z'), nonce: 'n0nce1234567890a', requestId: 'req-1' }

describe('createSignInPayload', () => {
  it('always names mainnet, even when payments run on devnet', () => {
    const payload = createSignInPayload({
      account,
      cluster: 'solana:devnet' as SolanaClusterId,
      session,
      statement: 'Sign in to LUNKO',
    })

    expect(SIGN_IN_CHAIN_ID).toBe('solana:mainnet')
    expect(payload.chainId).toBe('solana:mainnet')
  })

  it('uses the https identity as uri and its host as domain', () => {
    const payload = createSignInPayload({ account, session, statement: 'Sign in to LUNKO' })

    expect(payload.uri).toBe('https://id.example.org')
    expect(payload.domain).toBe('id.example.org')
    expect(payload.address).toBe(account.address)
  })

  it('expires one minute after issue', () => {
    const payload = createSignInPayload({ account, session, statement: 'Sign in to LUNKO' })

    expect(payload.issuedAt).toBe('2026-12-05T10:00:00.000Z')
    expect(payload.expirationTime).toBe('2026-12-05T10:01:00.000Z')
  })
})
