// The invisible bot check of the reservation form: an ALTCHA v2 proof of work (PBKDF2/SHA-256),
// signed by Edge and solved by the browser in the background. No cookies, no third party, nothing
// about the visitor is kept: the solved challenge is spent once under a hash of its nonce.

import { createHmac } from 'node:crypto'

import { createChallenge, randomInt, verifySolution, type Challenge, type Solution } from 'altcha-lib'
import { deriveKey } from 'altcha-lib/algorithms/pbkdf2'

import type { EdgeConfig } from './config.ts'
import { HttpError } from './http.ts'

export const POW_ALGORITHM = 'PBKDF2/SHA-256'
export const POW_TTL_SECONDS = 600
/** The most a busy day multiplies the work by. */
export const POW_RAMP_MAX_FACTOR = 16

/**
 * How many times the usual work a reservation costs when a counter of the day stands at `count`: the
 * usual below `from`, then twice, and twice again every `step` more, up to ×16. A crowd or a flood
 * slows itself down; nobody is refused for it. A counter without a ramp (`from` null) costs nothing.
 */
export function rampFactor(count: number, from: number | null, step: number): number {
  if (from === null || count < from) return 1
  const doublings = 1 + Math.floor((count - from) / Math.max(step, 1))
  return Math.min(2 ** Math.min(doublings, 30), POW_RAMP_MAX_FACTOR)
}

/** The counter range of a challenge that costs `work` times the usual. */
export function powCounterMax(pow: EdgeConfig['reservations']['pow'], work: number): number {
  return pow.counterMax * work
}

function secrets(secret: Buffer) {
  const derive = (purpose: string) => createHmac('sha256', secret).update(purpose).digest('base64url')
  return {
    hmacSignatureSecret: derive('altcha-challenge-v1'),
    hmacKeySignatureSecret: derive('altcha-key-v1'),
  }
}

export async function createPow(
  secret: Buffer,
  pow: EdgeConfig['reservations']['pow'],
  now: number,
  work = 1,
): Promise<Challenge> {
  return createChallenge({
    algorithm: POW_ALGORITHM,
    cost: pow.cost,
    // Deterministic mode: Edge knows the answer, so checking a solution costs one signature.
    counter: randomInt(powCounterMax(pow, work)),
    // Signed with the challenge: a reservation checks it was solved at the work its networks ask for.
    data: { work },
    deriveKey,
    expiresAt: Math.floor(now / 1000) + POW_TTL_SECONDS,
    ...secrets(secret),
  })
}

/** Checks a solved challenge (base64 JSON `{ challenge, solution }`); returns its nonce and expiry. */
export async function checkPow(
  secret: Buffer,
  payload: unknown,
  now: number,
): Promise<{ nonce: string; expiresAt: number; work: number }> {
  if (typeof payload !== 'string' || payload.length === 0 || payload.length > 4096) {
    throw new HttpError(400, 'invalid_pow', 'pow: the solved challenge, base64')
  }
  let parsed: { challenge?: Challenge; solution?: Solution }
  try {
    parsed = JSON.parse(Buffer.from(payload, 'base64').toString('utf8')) as typeof parsed
  } catch {
    throw new HttpError(400, 'invalid_pow', 'pow: the solved challenge, base64')
  }
  const { challenge, solution } = parsed ?? {}
  const parameters = challenge?.parameters
  if (
    !parameters ||
    typeof parameters.nonce !== 'string' ||
    !/^[0-9a-f]{32}$/.test(parameters.nonce) ||
    typeof parameters.expiresAt !== 'number' ||
    typeof challenge.signature !== 'string' ||
    !solution ||
    !Number.isInteger(solution.counter) ||
    typeof solution.derivedKey !== 'string'
  ) {
    throw new HttpError(400, 'invalid_pow', 'pow: the solved challenge, base64')
  }
  if (parameters.algorithm !== POW_ALGORITHM || parameters.expiresAt * 1000 < now) {
    throw new HttpError(403, 'bot_check_failed', 'the check failed; ask for a new one')
  }
  let verified = false
  try {
    verified = (await verifySolution({ challenge, solution, deriveKey, ...secrets(secret) })).verified
  } catch {
    verified = false
  }
  if (!verified) throw new HttpError(403, 'bot_check_failed', 'the check failed; ask for a new one')
  const work = parameters.data?.work
  return {
    nonce: parameters.nonce,
    expiresAt: parameters.expiresAt * 1000,
    work: typeof work === 'number' && Number.isInteger(work) && work >= 1 && work <= POW_RAMP_MAX_FACTOR ? work : 1,
  }
}
