// A messaging identity key as the app holds one: secp256k1, signing EIP-191 personal messages, as the
// XMTP SDK's LocalSigningKey does. Made up for each test.

import { secp256k1 } from '@noble/curves/secp256k1.js'
import { keccak_256 } from '@noble/hashes/sha3.js'

import { inboxIdOf, personalMessageHash } from '../src/xmtp-identity.ts'

export interface Identity {
  secretKey: Uint8Array
  /** `0x` and 40 lowercase hex characters. */
  address: string
  /** The inbox XMTP derives from the address (nonce 0). */
  inboxId: string
}

export function newIdentity(): Identity {
  const secretKey = secp256k1.utils.randomSecretKey()
  const publicKey = secp256k1.getPublicKey(secretKey, false)
  const address = `0x${Buffer.from(keccak_256(publicKey.subarray(1)))
    .subarray(12)
    .toString('hex')}`
  return { address, inboxId: inboxIdOf(address), secretKey }
}

/** An EIP-191 personal signature `r‖s‖v`, `v` 27 or 28, as 130 lowercase hex characters. */
export function signAsIdentity(identity: Identity, text: string): string {
  const recovered = secp256k1.sign(personalMessageHash(text), identity.secretKey, {
    format: 'recovered',
    prehash: false,
  })
  return Buffer.concat([recovered.subarray(1), Buffer.of(27 + (recovered[0] ?? 0))]).toString('hex')
}
