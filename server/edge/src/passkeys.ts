// Passkeys as a Name Key (WebAuthn, relying party `lunko.app`), through @simplewebauthn/server.
// Challenges carry no state: each is an HMAC over its purpose and expiry, and is spent once.
// The account label never names the @name: a passkey list shows "LUNKO · Name Key".

import { randomBytes } from 'node:crypto'

import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
  type AuthenticationResponseJSON,
  type PublicKeyCredentialCreationOptionsJSON,
  type PublicKeyCredentialRequestOptionsJSON,
  type RegistrationResponseJSON,
} from '@simplewebauthn/server'

import type { EdgeConfig } from './config.ts'
import { HttpError } from './http.ts'
import {
  checkPasskeyChallenge,
  createPasskeyChallenge,
  PASSKEY_CHALLENGE_TTL_MS,
  spentId,
  type ReservationAction,
  type StoredPasskey,
} from './reservations.ts'

const LABEL = { uk: 'LUNKO · Ключ імені', en: 'LUNKO · Name Key' } as const

export type Spend = (id: string, expiresAt: number) => Promise<boolean>

const failed = () => new HttpError(401, 'passkey_failed', 'the passkey answer was not accepted')

/** The purpose a challenge is bound to: registration, or one action (and, to move a name, one device). */
export function authPurpose(action: ReservationAction, binding: string | null): string {
  return `auth.${action}.${binding ?? '-'}`
}

/** A checker for the challenge in the client data: issued here, for this purpose, unexpired, used once. */
function challengeChecker(secret: Buffer, purpose: string, now: number, spend: Spend) {
  return async (challenge: string): Promise<boolean> => {
    const token = Buffer.from(challenge, 'base64url').toString('utf8')
    const expiresAt = checkPasskeyChallenge(secret, token, purpose, now)
    return expiresAt !== null && (await spend(spentId('passkey', token), expiresAt))
  }
}

export async function registrationOptions(
  passkey: EdgeConfig['passkey'],
  secret: Buffer,
  now: number,
  locale: 'uk' | 'en',
): Promise<PublicKeyCredentialCreationOptionsJSON> {
  const label = LABEL[locale]
  return generateRegistrationOptions({
    rpName: 'LUNKO',
    rpID: passkey.rpId,
    userName: label,
    userDisplayName: label,
    // A new random user id for every Name Key: two passkeys never look like one person.
    userID: new Uint8Array(randomBytes(16)),
    challenge: createPasskeyChallenge(secret, 'register', now).token,
    timeout: PASSKEY_CHALLENGE_TTL_MS,
    attestationType: 'none',
    authenticatorSelection: { residentKey: 'required', requireResidentKey: true, userVerification: 'required' },
  })
}

export async function authenticationOptions(
  passkey: EdgeConfig['passkey'],
  secret: Buffer,
  now: number,
  action: ReservationAction,
  binding: string | null,
): Promise<PublicKeyCredentialRequestOptionsJSON> {
  return generateAuthenticationOptions({
    rpID: passkey.rpId,
    challenge: createPasskeyChallenge(secret, authPurpose(action, binding), now).token,
    timeout: PASSKEY_CHALLENGE_TTL_MS,
    userVerification: 'required',
  })
}

/** A new passkey from `startRegistration`: its id, public key and counter. */
export async function verifyRegistration(
  response: unknown,
  passkey: EdgeConfig['passkey'],
  secret: Buffer,
  now: number,
  spend: Spend,
): Promise<{ id: string; publicKey: Uint8Array; counter: number }> {
  if (!response || typeof response !== 'object')
    throw new HttpError(400, 'invalid_key', 'key.response: the passkey answer')
  try {
    const result = await verifyRegistrationResponse({
      response: response as RegistrationResponseJSON,
      expectedChallenge: challengeChecker(secret, 'register', now, spend),
      expectedOrigin: passkey.origins,
      expectedRPID: passkey.rpId,
      requireUserVerification: true,
    })
    if (!result.verified) throw failed()
    const { id, publicKey, counter } = result.registrationInfo.credential
    if (!/^[A-Za-z0-9_-]{16,1366}$/.test(id)) throw failed()
    return { id, publicKey, counter }
  } catch (error) {
    if (error instanceof HttpError) throw error
    throw failed()
  }
}

/** The passkey's answer from `startAuthentication` for one action; returns the new counter. */
export async function verifyAuthentication(
  response: AuthenticationResponseJSON,
  credential: StoredPasskey,
  passkey: EdgeConfig['passkey'],
  secret: Buffer,
  now: number,
  purpose: string,
  spend: Spend,
): Promise<number> {
  try {
    const result = await verifyAuthenticationResponse({
      response,
      expectedChallenge: challengeChecker(secret, purpose, now, spend),
      expectedOrigin: passkey.origins,
      expectedRPID: passkey.rpId,
      credential: { id: credential.id, publicKey: new Uint8Array(credential.publicKey), counter: credential.counter },
      requireUserVerification: true,
    })
    if (!result.verified) throw failed()
    return result.authenticationInfo.newCounter
  } catch {
    throw failed()
  }
}
