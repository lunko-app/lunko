import { getBase64Decoder } from '@solana/kit'

import type { MessagingToken } from '@/adapters/messaging/xmtp'
import { EDGE_URL } from '@/core/config'
import { loadDeviceKey } from '@/features/account/data-access/device-key'
import { type HandleProblem, problemOfRule } from '@/features/account/util/handle'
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

/**
 * Lunko Edge asks to try again later: it cannot check names on the network right now
 * (`503 name_check_unavailable`), or this phone asked too often (`429`). Both say when, in `retry-after`.
 */
export class EdgeBusyError extends EdgeError {
  constructor(
    status: number,
    code: string,
    readonly retryAfterSeconds: number | null,
  ) {
    super(status, code)
    this.name = 'EdgeBusyError'
  }
}

interface EdgeAnswer {
  status: number
  body: Record<string, unknown>
  /** Seconds from the `retry-after` header, when Edge sends one. */
  retryAfter: number | null
}

function retryAfterOf(value: string | null): number | null {
  const seconds = Number(value)
  return value !== null && Number.isFinite(seconds) && seconds > 0 ? seconds : null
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
      retryAfter: retryAfterOf(response.headers.get('retry-after')),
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
  const code = typeof answer.body.error === 'string' ? answer.body.error : 'unknown'
  // "Try again later" is an answer about now, not a refusal: the screen says so in plain words.
  if (answer.status === 503 || answer.status === 429) return new EdgeBusyError(answer.status, code, answer.retryAfter)
  return new EdgeError(answer.status, code)
}

/** Why Edge says a handle is not free: taken, kept back, too close to a taken one, or held for its `.skr` owner. */
export type HandleReason = 'taken' | 'reserved' | 'look_alike' | 'held_for_skr'

const HANDLE_REASONS: readonly HandleReason[] = ['taken', 'reserved', 'look_alike', 'held_for_skr']

function reasonOf(value: unknown): HandleReason | null {
  return HANDLE_REASONS.find((reason) => reason === value) ?? null
}

/** A handle Edge's rules refuse, with the rule the app can name (null for one it does not know yet). */
function invalidHandle(answer: EdgeAnswer, handle: string): { reason: 'invalid'; rule: HandleProblem | null } | null {
  if (answer.status !== 400 || answer.body.error !== 'invalid_handle') return null
  return { reason: 'invalid', rule: problemOfRule(answer.body.rule, handle) }
}

export type HandleAvailability =
  | { available: true }
  | { available: false; reason: HandleReason }
  | { available: false; reason: 'invalid'; rule: HandleProblem | null }

/** Whether a handle with the right format is free. Edge answers without knowing who asks. */
export async function checkHandle(handle: string, signal?: AbortSignal): Promise<HandleAvailability> {
  const answer = await callEdge(`/names/${encodeURIComponent(handle)}`, { method: 'GET', signal })
  const invalid = invalidHandle(answer, handle)
  if (invalid) return { available: false, ...invalid }
  if (answer.status !== 200 || typeof answer.body.available !== 'boolean') throw refused(answer)
  if (answer.body.available) return { available: true }
  // A reason this version does not know yet still means "not free".
  return { available: false, reason: reasonOf(answer.body.reason) ?? 'taken' }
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
  | { status: HandleReason }
  | { status: 'invalid'; rule: HandleProblem | null }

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
    const reason = reasonOf(answer.body.error)
    if (reason) return { status: reason }
    if (answer.body.error === 'key_has_name' && registered) return { handle: registered, status: 'key_has_name' }
  }
  const invalid = invalidHandle(answer, handle)
  if (invalid) return { rule: invalid.rule, status: 'invalid' }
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

/** The fields of a wallet sign-in (SIWS), issued by Edge and passed to the wallet unchanged. */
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

const CHALLENGE_FIELDS = [
  'domain',
  'statement',
  'uri',
  'version',
  'chainId',
  'nonce',
  'issuedAt',
  'expirationTime',
] as const

export async function requestWalletChallenge(): Promise<WalletChallenge> {
  const answer = await callEdge('/wallet/challenge', { method: 'POST' })
  if (answer.status !== 200 || !CHALLENGE_FIELDS.every((field) => typeof answer.body[field] === 'string')) {
    throw refused(answer)
  }
  return Object.fromEntries(CHALLENGE_FIELDS.map((field) => [field, answer.body[field]])) as unknown as WalletChallenge
}

export interface WalletBinding {
  address: string
  boundAt: string
  seekerBadge: boolean
}

/**
 * Binds the wallet that signed `challenge` to this account. The device key signs over the same
 * nonce, so Edge knows that the wallet and the account both agreed (IDENTITY «Прив'язка гаманця»).
 */
export async function bindWallet(
  challenge: WalletChallenge,
  signIn: { address: string; signedMessage: Uint8Array; signature: Uint8Array },
): Promise<WalletBinding> {
  const key = await loadDeviceKey()
  const base64 = getBase64Decoder()
  const answer = await callEdge('/wallet/bind', {
    body: {
      publicKey: key.publicKeyHex,
      signature: await key.sign(SIGNED_MESSAGE.walletBind(signIn.address, challenge.nonce)),
      wallet: {
        address: signIn.address,
        message: base64.decode(signIn.signedMessage),
        signature: base64.decode(signIn.signature),
      },
    },
    method: 'POST',
  })
  const { address, boundAt, seekerBadge } = answer.body
  if (answer.status !== 200 || typeof address !== 'string' || typeof boundAt !== 'string') throw refused(answer)
  return { address, boundAt, seekerBadge: seekerBadge === true }
}

export async function unbindWallet(): Promise<void> {
  const proof = await signedProof(SIGNED_MESSAGE.walletUnbind)
  const answer = await callEdge('/wallet/unbind', { body: proof, method: 'POST' })
  if (answer.status !== 200) throw refused(answer)
}

export type SeekerBadgeResult =
  { status: 'shown'; skr: string | null } | { status: 'hidden' } | { status: 'no_token' } | { status: 'token_in_use' }

/** The person's own tap: Edge checks the Genesis Token on mainnet and shows or hides the badge (H-07). */
export async function setSeekerBadge(show: boolean): Promise<SeekerBadgeResult> {
  const proof = await signedProof((nonce) => SIGNED_MESSAGE.seekerBadge(show, nonce))
  const answer = await callEdge('/wallet/seeker-badge', { body: { ...proof, show }, method: 'POST' })
  if (answer.status === 409 && answer.body.error === 'token_in_use') return { status: 'token_in_use' }
  if (answer.status !== 200) throw refused(answer)
  if (answer.body.seeker === true) {
    return { skr: typeof answer.body.skr === 'string' ? answer.body.skr : null, status: 'shown' }
  }
  return answer.body.reason === 'no_token' ? { status: 'no_token' } : { status: 'hidden' }
}

export interface SeekerIdentity {
  seeker: boolean
  skr: string | null
  checkedAt: string | null
}

/** The badge and `.skr` name of @handle as Edge sees them now, checked again on mainnet (H-07). */
export async function fetchSeekerIdentity(handle: string, signal?: AbortSignal): Promise<SeekerIdentity> {
  const answer = await callEdge(`/names/${encodeURIComponent(handle)}/seeker`, { method: 'GET', signal })
  if (answer.status !== 200) throw refused(answer)
  return {
    checkedAt: typeof answer.body.checkedAt === 'string' ? answer.body.checkedAt : null,
    seeker: answer.body.seeker === true,
    skr: typeof answer.body.skr === 'string' ? answer.body.skr : null,
  }
}

/** Whether `address` is the wallet @handle bound with a SIWS signature (FINANCE «Перевірений запит», check 1). */
export async function isWalletBoundTo(handle: string, address: string, signal?: AbortSignal): Promise<boolean> {
  const path = `/names/${encodeURIComponent(handle)}/wallet?address=${encodeURIComponent(address)}`
  const answer = await callEdge(path, { method: 'GET', signal })
  if (answer.status !== 200 || typeof answer.body.bound !== 'boolean') throw refused(answer)
  return answer.body.bound
}
