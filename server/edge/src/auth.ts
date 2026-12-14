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
  /**
   * Signed twice, by the device key and by the messaging identity key (EIP-191), over the account's own
   * @name: Edge links a name only to an inbox whose key the same phone holds.
   */
  inboxBind: (handle: string, inboxId: string, nonce: string) =>
    `LUNKO inbox bind v1\nhandle: ${handle}\ninbox: ${inboxId}\nnonce: ${nonce}`,
  /** "Is this the wallet @handle bound?", asked by the payer's own account (`POST /names/wallet`). */
  walletCheck: (handle: string, address: string, nonce: string) =>
    `LUNKO wallet check v1\nhandle: ${handle}\naddress: ${address}\nnonce: ${nonce}`,
  /** "Is this inbox @handle's?", asked by the reader's own account: the answers are counted per account. */
  inboxCheck: (handle: string, inboxId: string, nonce: string) =>
    `LUNKO inbox check v1\nhandle: ${handle}\ninbox: ${inboxId}\nnonce: ${nonce}`,
  /**
   * Turns search by exact @name on or off for the signing account, or only reads it (`POST /names/findable`):
   * `state` is `on`, `off` or `read`.
   */
  findable: (state: 'on' | 'off' | 'read', nonce: string) => `LUNKO findable v1\nfindable: ${state}\nnonce: ${nonce}`,
  /** A search by exact @name, asked by the searcher's own account (`POST /names/find`). */
  nameFind: (handle: string, nonce: string) => `LUNKO name find v1\nhandle: ${handle}\nnonce: ${nonce}`,
  /** Deletes the account that holds @handle: the text names the name the person confirmed. */
  accountDelete: (handle: string, nonce: string) => `LUNKO account delete v1\nhandle: ${handle}\nnonce: ${nonce}`,
  /** A report about `inboxId`; `sha256` is the hex digest of the report text exactly as sent (src/reports.ts). */
  report: (inboxId: string, sha256: string, nonce: string) =>
    `LUNKO report v1\ninbox: ${inboxId}\nsha256: ${sha256}\nnonce: ${nonce}`,
  /** In-app feedback; `sha256` is the hex digest of the feedback text exactly as sent (src/feedback.ts). */
  feedback: (sha256: string, nonce: string) => `LUNKO feedback v1\nsha256: ${sha256}\nnonce: ${nonce}`,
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

/** Expiry in Unix seconds, 16 random bytes and a SHA-256 MAC, both base64url without padding. */
const CHALLENGE = /^(\d{10})\.([A-Za-z0-9_-]{22})\.([A-Za-z0-9_-]{43})$/

/** Accepts only a challenge this Edge issued and that has not expired. */
export function checkChallenge(nonce: unknown, secret: Buffer, now: number): string {
  const parts = typeof nonce === 'string' ? CHALLENGE.exec(nonce) : null
  if (!parts) throw new HttpError(400, 'invalid_nonce', 'nonce: the challenge from /auth/challenge')
  const [, expires = '', random = '', mac = ''] = parts
  // The MAC is compared as the exact text issued, not as decoded bytes: a decoder skips stray
  // characters and the two unused bits of the last one, and spent challenges are kept as text.
  const expected = Buffer.from(createHmac('sha256', secret).update(`${expires}.${random}`).digest('base64url'))
  const given = Buffer.from(mac)
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) {
    throw new HttpError(401, 'invalid_nonce', 'the challenge was not issued by this server')
  }
  if (Number(expires) * 1000 < now) {
    throw new HttpError(401, 'expired_nonce', 'the challenge expired; ask for a new one')
  }
  return parts[0]
}

/** When a challenge that `checkChallenge` accepted expires (ms since epoch). */
export function challengeExpiresAt(nonce: string): number {
  return Number(nonce.slice(0, nonce.indexOf('.'))) * 1000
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
