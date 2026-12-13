import { beforeEach, describe, expect, it, jest } from '@jest/globals'

import type { ClaimResult, HandleAvailability } from '@/features/account/data-access/edge-account'
import { encodeRecoveryCode } from '@/features/account/util/recovery-code'

import { readRecoveryCode, restoreAccount } from './recovery-key'

// «I already have an account» in the order that keeps it safe: the checksum on the phone first,
// then Edge must say the name is taken (a free name is never claimed here), then the phone's own
// named key is left alone, then the typed-back key asks for the name, and only then does it become
// this phone's device key. Edge and the secure store are stand-ins that write down what was asked.

const mockCalls: string[] = []
let mockAvailability: HandleAvailability = { available: false, reason: 'taken' }
let mockClaim: ClaimResult = { handle: 'olena', status: 'already_yours' }
/** What Edge answers when this phone's own key asks (a key from before 1.1.1 has no name written down). */
let mockPhoneClaim: ClaimResult = { status: 'taken' }
let mockOwn: { seed: Uint8Array; publicKeyHex: string; handle: string | null } | null = null
const mockAdopted: { seed: Uint8Array; handle: string }[] = []
const mockClaimSigners: unknown[] = []

jest.mock('@/features/account/data-access/edge-account', () => ({
  checkHandle: async (handle: string) => {
    mockCalls.push(`check ${handle}`)
    return mockAvailability
  },
  claimHandle: async (handle: string, skr: unknown, signer: { publicKeyHex: string }) => {
    const phone = signer.publicKeyHex === 'own'
    mockCalls.push(`claim ${handle}${skr ? ' with skr' : ''}${phone ? ' by this phone' : ''}`)
    mockClaimSigners.push(signer)
    return phone ? mockPhoneClaim : mockClaim
  },
}))
jest.mock('@/features/account/data-access/device-key', () => ({
  adoptDeviceKey: async (seed: Uint8Array, handle: string) => {
    mockCalls.push(`adopt ${handle}`)
    mockAdopted.push({ handle, seed })
  },
  deviceKeyFromSeed: async (seed: Uint8Array) => ({ publicKeyHex: `typed-back ${seed[0]}`, sign: async () => '' }),
  loadDeviceKey: async () => ({ publicKeyHex: mockOwn?.publicKeyHex ?? 'made now', sign: async () => '' }),
  peekDeviceKey: async () => mockOwn,
  rememberDeviceKeyName: async (publicKeyHex: string, handle: string) => {
    mockCalls.push(`remember ${handle} for ${publicKeyHex}`)
  },
}))

const SEED = Uint8Array.from({ length: 32 }, (_, index) => index + 1)
const OTHER_SEED = new Uint8Array(32).fill(9)
let code = ''

beforeEach(async () => {
  mockCalls.length = 0
  mockAdopted.length = 0
  mockClaimSigners.length = 0
  mockAvailability = { available: false, reason: 'taken' }
  mockClaim = { handle: 'olena', status: 'already_yours' }
  mockPhoneClaim = { status: 'taken' }
  mockOwn = null
  code = await encodeRecoveryCode(SEED)
})

/** The code with its last character changed: the checksum no longer fits. */
function typo(text: string): string {
  const last = text.at(-1) === '0' ? '1' : '0'
  return `${text.slice(0, -1)}${last}`
}

describe('restoring an account with its recovery key', () => {
  it('brings the account back when the key owns the name, and only then keeps the key', async () => {
    expect(await restoreAccount('olena', code)).toEqual({ handle: 'olena', status: 'restored' })
    expect(mockCalls).toEqual(['check olena', 'claim olena', 'adopt olena'])
    expect(mockAdopted).toEqual([{ handle: 'olena', seed: SEED }])
    // The claim is signed by the typed-back key, not by a key this phone made.
    expect(mockClaimSigners).toEqual([expect.objectContaining({ publicKeyHex: 'typed-back 1' })])
  })

  it('accepts `key_has_name`: the key brings back the name it registered', async () => {
    mockClaim = { handle: 'olena_k', status: 'key_has_name' }
    expect(await restoreAccount('olena', code)).toEqual({ handle: 'olena_k', status: 'restored' })
    expect(mockAdopted).toEqual([{ handle: 'olena_k', seed: SEED }])
  })

  it('refuses a code with a typo before Edge is asked anything', async () => {
    expect(await restoreAccount('olena', typo(code))).toEqual({ status: 'bad_code' })
    expect(await restoreAccount('olena', 'not a key')).toEqual({ status: 'bad_code' })
    expect(mockCalls).toEqual([])
  })

  it('refuses a free name and never claims it', async () => {
    mockAvailability = { available: true }
    expect(await restoreAccount('nobody_here', code)).toEqual({ status: 'no_account' })
    expect(mockCalls).toEqual(['check nobody_here'])
  })

  it('refuses a name that is kept back or only looks like a taken one', async () => {
    for (const reason of ['reserved', 'look_alike', 'held_for_skr'] as const) {
      mockCalls.length = 0
      mockAvailability = { available: false, reason }
      expect(await restoreAccount('olena', code)).toEqual({ status: 'no_account' })
      expect(mockCalls).toEqual(['check olena'])
    }
    mockAvailability = { available: false, reason: 'invalid', rule: 'start' }
    expect(await restoreAccount('olena', code)).toEqual({ status: 'no_account' })
  })

  it('refuses a key that does not own the name, and this phone keeps the key it had', async () => {
    for (const claim of [
      { status: 'taken' },
      { status: 'look_alike' },
      { handle: 'olena', status: 'claimed' },
    ] as const) {
      mockCalls.length = 0
      mockClaim = claim
      expect(await restoreAccount('olena', code)).toEqual({ status: 'wrong_key' })
      expect(mockCalls).toEqual(['check olena', 'claim olena'])
    }
    expect(mockAdopted).toEqual([])
  })

  it('never writes over a key of this phone that has a name of its own', async () => {
    mockOwn = { handle: 'new_name', publicKeyHex: 'own', seed: OTHER_SEED }
    expect(await restoreAccount('olena', code)).toEqual({ handle: 'new_name', status: 'phone_has_name' })
    expect(mockCalls).toEqual(['check olena'])
    expect(mockAdopted).toEqual([])
  })

  it('asks Edge about a key of this phone from before 1.1.1, and leaves it alone when it has a name', async () => {
    mockOwn = { handle: null, publicKeyHex: 'own', seed: OTHER_SEED }
    for (const answer of [
      { handle: 'old_name', status: 'key_has_name' },
      { handle: 'olena', status: 'already_yours' },
    ] as const) {
      mockCalls.length = 0
      mockPhoneClaim = answer
      expect(await restoreAccount('olena', code)).toEqual({ handle: answer.handle, status: 'phone_has_name' })
      expect(mockCalls).toEqual(['check olena', 'claim olena by this phone', `remember ${answer.handle} for own`])
    }
    expect(mockAdopted).toEqual([])
  })

  it('replaces a key of this phone that has no name yet, and takes back its own key', async () => {
    mockOwn = { handle: null, publicKeyHex: 'own', seed: OTHER_SEED }
    expect(await restoreAccount('olena', code)).toEqual({ handle: 'olena', status: 'restored' })
    expect(mockCalls).toEqual(['check olena', 'claim olena by this phone', 'claim olena', 'adopt olena'])
    mockCalls.length = 0
    mockOwn = { handle: 'olena', publicKeyHex: 'own', seed: SEED }
    expect(await restoreAccount('olena', code)).toEqual({ handle: 'olena', status: 'restored' })
    expect(mockCalls).toEqual(['check olena', 'claim olena', 'adopt olena'])
    expect(mockAdopted).toHaveLength(2)
  })
})

describe('the recovery key on screen', () => {
  it('is this phone’s device key as a code, or nothing without a key', async () => {
    mockOwn = { handle: 'olena', publicKeyHex: 'own', seed: SEED }
    expect(await readRecoveryCode()).toBe(code)
    mockOwn = null
    expect(await readRecoveryCode()).toBeNull()
  })
})
