import { mapHashToField } from '@noble/curves/abstract/modular.js'
import { ed25519 } from '@noble/curves/ed25519.js'
import { secp256k1 } from '@noble/curves/secp256k1.js'
import { hkdf } from '@noble/hashes/hkdf.js'
import { sha256 } from '@noble/hashes/sha2.js'
import { keccak_256 } from '@noble/hashes/sha3.js'

import { toHex } from '@/features/account/util/ed25519'

// The keys a recovery key guards. HKDF-SHA256 (RFC 5869) with the salt "LUNKO recovery v2" gives three:
// - `edge`: the account's key for Lunko Edge, Ed25519 (RFC 8032) over a 32-byte seed. Edge keeps only a
//   hash of its public key; it signs where only the person may act (revoke a device, replace the key,
//   bind the @name to an inbox);
// - `xmtp`: the inbox's recovery identity, secp256k1 over 48 bytes reduced to the curve's scalar field
//   (`mapHashToField`, FIPS 186-5 A.2.1), the only key that revokes a device in the messaging network;
// - `archive`: 32 bytes for the encrypted copy of the chats; the phone keeps it, since no copy can be
//   made without it.
// No cryptography of our own: @noble/hashes and @noble/curves, the same as Lunko Edge. The derivation is
// for good, like the code: every later version derives the same keys from the same code.

const encoder = new TextEncoder()
const SALT = encoder.encode('LUNKO recovery v2')

function derive(key: Uint8Array, purpose: 'edge' | 'xmtp' | 'archive', length: number): Uint8Array {
  return hkdf(sha256, key, SALT, encoder.encode(purpose), length)
}

export interface RecoveryEdgeKey {
  /** The public key as 64 lowercase hex characters, the form Lunko Edge reads. */
  readonly publicKeyHex: string
  /** Signs `text` as UTF-8; the signature as 128 lowercase hex characters. */
  sign(text: string): string
}

export interface RecoveryIdentityKey {
  /** The Ethereum address of the key, lower case with 0x: the inbox's recovery identity. */
  readonly address: string
  /**
   * The secp256k1 private key (32 bytes), handed only to the messaging SDK's own signer; the app checks
   * that the SDK reads the same `address` from it before anything is signed.
   */
  readonly privateKey: Uint8Array
}

export interface RecoveryKeys {
  readonly edge: RecoveryEdgeKey
  readonly identity: RecoveryIdentityKey
  readonly archive: Uint8Array
}

/** The Ethereum address of a secp256k1 private key. */
export function addressOf(privateKey: Uint8Array): string {
  const publicKey = secp256k1.getPublicKey(privateKey, false)
  return `0x${toHex(keccak_256(publicKey.slice(1)).slice(-20))}`
}

/** The keys of a recovery key (16 bytes). Pure: the same key always gives the same keys. */
export function deriveRecoveryKeys(key: Uint8Array): RecoveryKeys {
  if (key.length !== 16) throw new Error('A recovery key is 16 bytes')
  const edgeSeed = derive(key, 'edge', 32)
  const edgePublic = toHex(ed25519.getPublicKey(edgeSeed))
  const identityKey = mapHashToField(derive(key, 'xmtp', 48), secp256k1.Point.Fn.ORDER)
  const address = addressOf(identityKey)
  return {
    archive: derive(key, 'archive', 32),
    edge: {
      publicKeyHex: edgePublic,
      sign: (text) => toHex(ed25519.sign(encoder.encode(text), edgeSeed)),
    },
    identity: { address, privateKey: identityKey },
  }
}
