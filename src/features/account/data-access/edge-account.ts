import type { MessagingToken } from '@/adapters/messaging/xmtp'
import { EDGE_URL } from '@/core/config'
import { loadDeviceKey } from '@/features/account/data-access/device-key'
import { SIGNED_MESSAGE } from '@/features/account/util/signed-messages'

// Account calls to Lunko Edge. A request that acts for the account carries the device key's
// public key and its signature over a fresh challenge from Edge. Never a phone number, an e-mail,
// a wallet address or the display name.

const TIMEOUT_MS = 10_000

/** Lunko Edge could not be reached: no internet, or no answer in time. */
export class EdgeUnreachableError extends Error {
  constructor() {
    super('Lunko Edge could not be reached')
    this.name = 'EdgeUnreachableError'
  }
}

/** Lunko Edge answered with an error. */
export class EdgeError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
  ) {
    super(`Lunko Edge refused the request (HTTP ${status}, ${code})`)
    this.name = 'EdgeError'
  }
}

interface EdgeAnswer {
  status: number
  body: Record<string, unknown>
}

async function callEdge(path: string, init: { method: 'GET' | 'POST'; body?: unknown; signal?: AbortSignal }) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS)
  const cancel = () => controller.abort()
  init.signal?.addEventListener('abort', cancel)
  try {
    const response = await fetch(`${EDGE_URL}${path}`, {
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
      headers: init.body === undefined ? undefined : { 'content-type': 'application/json' },
      method: init.method,
      signal: controller.signal,
    })
    const body: unknown = await response.json().catch(() => null)
    const answer: EdgeAnswer = {
      body: body && typeof body === 'object' ? (body as Record<string, unknown>) : {},
      status: response.status,
    }
    return answer
  } catch (error) {
    if (init.signal?.aborted) throw error
    throw new EdgeUnreachableError()
  } finally {
    clearTimeout(timer)
    init.signal?.removeEventListener('abort', cancel)
  }
}

function refused(answer: EdgeAnswer): EdgeError {
  return new EdgeError(answer.status, typeof answer.body.error === 'string' ? answer.body.error : 'unknown')
}

export type HandleAvailability = { available: true } | { available: false; reason: 'taken' | 'reserved' }

/** Whether a handle with the right format is free. Edge answers without knowing who asks. */
export async function checkHandle(handle: string, signal?: AbortSignal): Promise<HandleAvailability> {
  const answer = await callEdge(`/names/${encodeURIComponent(handle)}`, { method: 'GET', signal })
  if (answer.status !== 200 || typeof answer.body.available !== 'boolean') throw refused(answer)
  if (answer.body.available) return { available: true }
  return { available: false, reason: answer.body.reason === 'reserved' ? 'reserved' : 'taken' }
}

/** The device key's proof for one action: a fresh challenge from Edge, signed with `message`. */
async function signedProof(message: (nonce: string) => string) {
  const key = await loadDeviceKey()
  const challenge = await callEdge('/auth/challenge', { method: 'POST' })
  const nonce = challenge.body.nonce
  if (challenge.status !== 200 || typeof nonce !== 'string') throw refused(challenge)
  return { nonce, publicKey: key.publicKeyHex, signature: await key.sign(message(nonce)) }
}

export type ClaimResult =
  | { status: 'claimed'; handle: string }
  | { status: 'already_yours'; handle: string }
  /** This device key registered another handle earlier; a key has one handle. */
  | { status: 'key_has_name'; handle: string }
  | { status: 'taken' }
  | { status: 'reserved' }

/** Registers `handle` for this phone's device key. Two claims of one handle never both succeed. */
export async function claimHandle(handle: string): Promise<ClaimResult> {
  const proof = await signedProof((nonce) => SIGNED_MESSAGE.nameClaim(handle, nonce))
  const answer = await callEdge('/names', { body: { handle, ...proof }, method: 'POST' })
  const registered = typeof answer.body.handle === 'string' ? answer.body.handle : null
  if ((answer.status === 201 || answer.status === 200) && registered) {
    return answer.status === 201
      ? { handle: registered, status: 'claimed' }
      : { handle: registered, status: 'already_yours' }
  }
  if (answer.status === 409) {
    if (answer.body.error === 'taken') return { status: 'taken' }
    if (answer.body.error === 'reserved') return { status: 'reserved' }
    if (answer.body.error === 'key_has_name' && registered) return { handle: registered, status: 'key_has_name' }
  }
  throw refused(answer)
}

/** A short-lived messaging token. Edge issues it only to a device key that has a handle. */
export async function requestMessagingToken(): Promise<MessagingToken> {
  const proof = await signedProof(SIGNED_MESSAGE.messagingToken)
  const answer = await callEdge('/auth/messaging-token', { body: proof, method: 'POST' })
  const { expiresAt, token } = answer.body
  if (answer.status !== 200 || typeof token !== 'string' || typeof expiresAt !== 'string') throw refused(answer)
  return { expiresAt, token }
}
