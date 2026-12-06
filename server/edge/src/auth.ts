// Sign-in without a phone number or a wallet. The phone creates an Ed25519 key of its own and
// proves it holds that key by signing a short-lived challenge from Edge. Edge keeps no session
// state: a challenge is an HMAC over its expiry, so any Edge instance can check it.
//
// Other tables store the key's subject (a hash of the public key), never a name, a phone
// number or a wallet address.

import { createHash, createHmac, createPublicKey, randomBytes, timingSafeEqual, verify } from 'node:crypto'

import { HttpError } from './http.ts'

export const CHALLENGE_TTL_SECONDS = 120

/** Every signed message names its purpose, so a signature for one action never works for another. */
export const SIGNED_MESSAGE = {
  nameClaim: (handle: string, nonce: string) => `LUNKO name claim v1\nhandle: ${handle}\nnonce: ${nonce}`,
  messagingToken: (nonce: string) => `LUNKO messaging token v1\nnonce: ${nonce}`,
  /** Signed over the wallet sign-in nonce, so that the wallet and the device agree on one binding. */
  walletBind: (address: string, nonce: string) => `LUNKO wallet bind v1\naddress: ${address}\nnonce: ${nonce}`,
  walletUnbind: (nonce: string) => `LUNKO wallet unbind v1\nnonce: ${nonce}`,
  seekerBadge: (show: boolean, nonce: string) => `LUNKO seeker badge v1\nshow: ${show ? 'yes' : 'no'}\nnonce: ${nonce}`,
} as const

export interface Challenge {
  nonce: string
  /** ISO 8601 time after which the challenge is refused. */
  expiresAt: string
}

export function createChallenge(secret: Buffer, now: number): Challenge {
  const expires = Math.floor(now / 1000) + CHALLENGE_TTL_SECONDS
  const body = `${expires}.${randomBytes(16).toString('base64url')}`
  const mac = createHmac('sha256', secret).update(body).digest('base64url')
  return { nonce: `${body}.${mac}`, expiresAt: new Date(expires * 1000).toISOString() }
}

/** Accepts only a challenge this Edge issued and that has not expired. */
export function checkChallenge(nonce: unknown, secret: Buffer, now: number): string {
  if (typeof nonce !== 'string' || nonce.length > 128) {
    throw new HttpError(400, 'invalid_nonce', 'nonce: the challenge from /auth/challenge')
  }
  const [expires, random, mac, ...rest] = nonce.split('.')
  if (!expires || !random || !mac || rest.length > 0 || !/^\d{10}$/.test(expires)) {
    throw new HttpError(400, 'invalid_nonce', 'nonce: the challenge from /auth/challenge')
  }
  const expected = createHmac('sha256', secret).update(`${expires}.${random}`).digest()
  const given = Buffer.from(mac, 'base64url')
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) {
    throw new HttpError(401, 'invalid_nonce', 'the challenge was not issued by this server')
  }
  if (Number(expires) * 1000 < now) {
    throw new HttpError(401, 'expired_nonce', 'the challenge expired; ask for a new one')
  }
  return nonce
}

// DER prefix of an Ed25519 SubjectPublicKeyInfo; the 32 key bytes follow it.
const ED25519_SPKI_PREFIX = Buffer.from('302a300506032b6570032100', 'hex')

/** An Ed25519 public key as 64 lowercase hex characters. */
export function parsePublicKey(value: unknown): Buffer {
  if (typeof value !== 'string' || !/^[0-9a-f]{64}$/.test(value)) {
    throw new HttpError(400, 'invalid_public_key', 'publicKey: Ed25519 key, 64 lowercase hex characters')
  }
  return Buffer.from(value, 'hex')
}

/** Throws unless `signature` (128 lowercase hex characters) signs `message` with `publicKey`. */
export function checkSignature(publicKey: Buffer, message: string, signature: unknown): void {
  if (typeof signature !== 'string' || !/^[0-9a-f]{128}$/.test(signature)) {
    throw new HttpError(400, 'invalid_signature', 'signature: Ed25519 signature, 128 lowercase hex characters')
  }
  const key = createPublicKey({ key: Buffer.concat([ED25519_SPKI_PREFIX, publicKey]), format: 'der', type: 'spki' })
  if (!verify(null, Buffer.from(message, 'utf8'), key, Buffer.from(signature, 'hex'))) {
    throw new HttpError(401, 'invalid_signature', 'the signature does not match the key')
  }
}

/** A stable pseudonymous id of a device key, the only form in which other tables store it. */
export function keySubject(publicKey: Buffer): string {
  const digest = createHash('sha256').update('lunko-subject-v1').update(publicKey).digest('base64url')
  return `k1_${digest.slice(0, 32)}`
}
