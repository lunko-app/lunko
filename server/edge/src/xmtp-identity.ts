// The messaging inbox of an account (IDENTITY «Модель облікового запису», MESSAGING «Ключі особи й
// відновлення»). The phone makes a secp256k1 identity key for XMTP, and XMTP derives the inbox from
// that key's Ethereum address. Edge never takes an inbox on the client's word: it recovers the
// address that signed the binding text (an EIP-191 personal signature) and derives the inbox from it,
// as XMTP does for an identity with nonce 0.
//
// The curve and the hash come from @noble/curves and @noble/hashes, audited libraries the app uses
// too, at the same versions: no home-made cryptography here.

import { createHash } from 'node:crypto'

import { secp256k1 } from '@noble/curves/secp256k1.js'
import { keccak_256 } from '@noble/hashes/sha3.js'

import { HttpError } from './http.ts'

/** An XMTP inbox id: 64 lowercase hex characters. */
export function parseInboxId(value: unknown): string {
  if (typeof value !== 'string' || !/^[0-9a-f]{64}$/.test(value)) {
    throw new HttpError(400, 'invalid_inbox', 'inboxId: 64 lowercase hex characters')
  }
  return value
}

/** The inbox XMTP gives an Ethereum address (`0x` and 40 hex) as its first identity, nonce 0. */
export function inboxIdOf(address: string): string {
  return createHash('sha256').update(`${address.toLowerCase()}0`).digest('hex')
}

/** What an EIP-191 personal signature signs: `keccak256("\x19Ethereum Signed Message:\n" + bytes + text)`. */
export function personalMessageHash(text: string): Uint8Array {
  const message = Buffer.from(text, 'utf8')
  return keccak_256(Buffer.concat([Buffer.from(`\x19Ethereum Signed Message:\n${message.length}`, 'utf8'), message]))
}

/**
 * The address (`0x` and 40 lowercase hex) whose key made `signature` over `text`: 65 bytes `r‖s‖v` as
 * 130 lowercase hex characters, `v` 27 or 28 (0 or 1 also). A high `s`, which Ethereum signers never
 * make, is refused, so one signature has one form.
 */
export function signerAddress(text: string, signature: unknown): string {
  if (typeof signature !== 'string' || !/^[0-9a-f]{130}$/.test(signature)) {
    throw new HttpError(
      400,
      'invalid_identity_signature',
      'identitySignature: 65 bytes (r, s, v), 130 lowercase hex characters',
    )
  }
  const bytes = Buffer.from(signature, 'hex')
  const v = bytes[64] ?? -1
  const recovery = v >= 27 ? v - 27 : v
  if (recovery !== 0 && recovery !== 1) {
    throw new HttpError(400, 'invalid_identity_signature', 'identitySignature: v is 27 or 28 (or 0 or 1)')
  }
  let publicKey: Uint8Array
  try {
    // noble's recovered form puts the recovery bit first, Ethereum's last.
    const parsed = secp256k1.Signature.fromBytes(
      Buffer.concat([Buffer.of(recovery), bytes.subarray(0, 64)]),
      'recovered',
    )
    if (parsed.hasHighS()) throw new Error('high s')
    publicKey = parsed.recoverPublicKey(personalMessageHash(text)).toBytes(false)
  } catch {
    throw new HttpError(401, 'invalid_identity_signature', 'the identity signature does not sign this text')
  }
  // An uncompressed key is 0x04 and 64 bytes; the address is the last 20 bytes of their keccak256.
  return `0x${Buffer.from(keccak_256(publicKey.subarray(1)))
    .subarray(12)
    .toString('hex')}`
}
