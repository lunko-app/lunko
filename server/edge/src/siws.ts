// Sign-in with Solana (SIWS) for binding a wallet to an account (IDENTITY "Прив'язка гаманця").
// Edge issues every field of the message; the app passes them to the wallet unchanged. Seed Vault
// has no native sign-in, so the mobile wallet adapter asks it to sign the same text as a message.
// Edge accepts only the exact text it expects and the Ed25519 signature of the address over it.
//
// The nonce is stateless (an HMAC over its expiry, like the device challenge) and single-use: the
// route spends it in the store before the binding is written. Sign-in always names mainnet (A-06).

import { createHmac, createPublicKey, randomBytes, timingSafeEqual, verify } from 'node:crypto'

import { HttpError } from './http.ts'
import { addressBytes, isWalletAddress } from './solana-identity.ts'

/** A sign-in nonce lives ten minutes or until its first use (PRIVACY). */
export const WALLET_NONCE_TTL_SECONDS = 600
export const SIGN_IN_CHAIN_ID = 'solana:mainnet'
export const SIGN_IN_STATEMENT = 'Link this wallet to your LUNKO account.'
const SIGN_IN_VERSION = '1'
const NONCE_PATTERN = /^(\d{10})([0-9a-f]{32})([0-9a-f]{32})$/
const MAX_MESSAGE_BYTES = 1024

export interface SignInSite {
  /** Host shown at the top of the message, e.g. `lunko.app`. */
  domain: string
  /** The app's identity URI, the same https address the wallet shows (A-06). */
  uri: string
}

/** The fields of a SIWS input, in the wallet-standard format the wallet adapter turns into text. */
export interface WalletChallenge {
  domain: string
  statement: string
  uri: string
  version: string
  chainId: string
  nonce: string
  issuedAt: string
  expirationTime: string
}

function nonceMac(secret: Buffer, expires: string, random: string): Buffer {
  // A purpose prefix keeps a wallet nonce from ever passing as another kind of challenge.
  return createHmac('sha256', secret).update(`wallet-sign-in-v1.${expires}.${random}`).digest().subarray(0, 16)
}

function challengeFor(site: SignInSite, nonce: string, expires: number): WalletChallenge {
  return {
    chainId: SIGN_IN_CHAIN_ID,
    domain: site.domain,
    expirationTime: new Date(expires * 1000).toISOString(),
    issuedAt: new Date((expires - WALLET_NONCE_TTL_SECONDS) * 1000).toISOString(),
    nonce,
    statement: SIGN_IN_STATEMENT,
    uri: site.uri,
    version: SIGN_IN_VERSION,
  }
}

export function createWalletChallenge(secret: Buffer, site: SignInSite, now: number): WalletChallenge {
  const expires = Math.floor(now / 1000) + WALLET_NONCE_TTL_SECONDS
  const random = randomBytes(16).toString('hex')
  const nonce = `${expires}${random}${nonceMac(secret, String(expires), random).toString('hex')}`
  return challengeFor(site, nonce, expires)
}

/** Accepts only a wallet nonce this Edge issued and that has not expired; returns its expiry (ms). */
export function checkWalletNonce(nonce: unknown, secret: Buffer, now: number): number {
  const match = typeof nonce === 'string' ? NONCE_PATTERN.exec(nonce) : null
  if (!match) throw new HttpError(400, 'invalid_nonce', 'nonce: the one from /wallet/challenge')
  const [, expires = '', random = '', mac = ''] = match
  const given = Buffer.from(mac, 'hex')
  if (!timingSafeEqual(given, nonceMac(secret, expires, random))) {
    throw new HttpError(401, 'invalid_nonce', 'the nonce was not issued by this server')
  }
  const expiresAt = Number(expires) * 1000
  if (expiresAt < now) throw new HttpError(401, 'expired_nonce', 'the sign-in expired; start again')
  return expiresAt
}

/** The exact SIWS text for `address`, built as the wallet-standard `createSignInMessageText` builds it. */
export function signInMessageText(challenge: WalletChallenge, address: string): string {
  return [
    `${challenge.domain} wants you to sign in with your Solana account:`,
    address,
    '',
    challenge.statement,
    '',
    `URI: ${challenge.uri}`,
    `Version: ${challenge.version}`,
    `Chain ID: ${challenge.chainId}`,
    `Nonce: ${challenge.nonce}`,
    `Issued At: ${challenge.issuedAt}`,
    `Expiration Time: ${challenge.expirationTime}`,
  ].join('\n')
}

export interface WalletSignIn {
  address?: unknown
  /** The signed message, base64. */
  message?: unknown
  /** The Ed25519 signature, base64 (64 bytes). */
  signature?: unknown
}

const ED25519_SPKI_PREFIX = Buffer.from('302a300506032b6570032100', 'hex')

function base64Bytes(value: unknown, field: string, max: number): Buffer {
  if (typeof value !== 'string' || value.length === 0 || value.length > Math.ceil(max / 3) * 4 + 4) {
    throw new HttpError(400, 'invalid_sign_in', `${field}: base64`)
  }
  const bytes = Buffer.from(value, 'base64')
  if (bytes.length === 0 || bytes.length > max) throw new HttpError(400, 'invalid_sign_in', `${field}: base64`)
  return bytes
}

/**
 * Checks a wallet sign-in against the nonce it names: the text must be exactly the one Edge
 * expects for this address, and the signature must be the address's. Returns the address and the
 * nonce; the caller spends the nonce.
 */
export function verifyWalletSignIn(
  input: WalletSignIn,
  secret: Buffer,
  site: SignInSite,
  now: number,
): { address: string; nonce: string; nonceExpiresAt: number } {
  if (!isWalletAddress(input.address)) throw new HttpError(400, 'invalid_address', 'address: a Solana address')
  const address = input.address
  const message = base64Bytes(input.message, 'message', MAX_MESSAGE_BYTES)
  const signature = base64Bytes(input.signature, 'signature', 64)
  if (signature.length !== 64) throw new HttpError(400, 'invalid_sign_in', 'signature: 64 bytes')
  const text = message.toString('utf8')
  const nonce = /\nNonce: ([^\n]+)\n/.exec(text)?.[1]
  const nonceExpiresAt = checkWalletNonce(nonce, secret, now)
  const expected = signInMessageText(challengeFor(site, nonce as string, nonceExpiresAt / 1000), address)
  if (text !== expected)
    throw new HttpError(401, 'invalid_sign_in', 'the signed text is not the one this server asked for')
  const key = createPublicKey({
    format: 'der',
    key: Buffer.concat([ED25519_SPKI_PREFIX, addressBytes(address)]),
    type: 'spki',
  })
  if (!verify(null, message, key, signature)) {
    throw new HttpError(401, 'invalid_signature', 'the signature does not match the wallet')
  }
  return { address, nonce: nonce as string, nonceExpiresAt }
}
