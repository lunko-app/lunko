import { getBase64Decoder } from '@solana/kit'

import type { MessagingToken } from '@/adapters/messaging/xmtp'
import { EDGE_URL } from '@/core/config'
import { type DeviceKey, loadDeviceKey, rememberDeviceKeyName } from '@/features/account/data-access/device-key'
import { type HandleProblem, normalizeHandle, problemOfRule } from '@/features/account/util/handle'
import type { RecoveryEdgeKey } from '@/features/account/util/recovery-keys'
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

export interface EdgeAnswer {
  status: number
  body: Record<string, unknown>
  /** Seconds from the `retry-after` header, when Edge sends one. */
  retryAfter: number | null
}

function retryAfterOf(value: string | null): number | null {
  const seconds = Number(value)
  return value !== null && Number.isFinite(seconds) && seconds > 0 ? seconds : null
}

/** One call to Lunko Edge; shared with data-access/edge-devices.ts. */
export async function callEdge(
  path: string,
  init: { method: 'GET' | 'POST'; body?: unknown; signal?: AbortSignal; timeoutMs?: number },
) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), init.timeoutMs ?? TIMEOUT_MS)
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

export function refused(answer: EdgeAnswer): EdgeError {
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

/**
 * Whether a handle with the right format is free. Edge answers without knowing who asks. The name
 * goes in the body: the hosting's request log keeps the address, never the body.
 */
export async function checkHandle(handle: string, signal?: AbortSignal): Promise<HandleAvailability> {
  const answer = await callEdge('/names/check', { body: { handle }, method: 'POST', signal })
  const invalid = invalidHandle(answer, handle)
  if (invalid) return { available: false, ...invalid }
  if (answer.status !== 200 || typeof answer.body.available !== 'boolean') throw refused(answer)
  if (answer.body.available) return { available: true }
  // A reason this version does not know yet still means "not free".
  return { available: false, reason: reasonOf(answer.body.reason) ?? 'taken' }
}

/** The device key's proof for one action: a fresh challenge from Edge, signed with `message`. */
async function signedProof(message: (nonce: string) => string, signer?: DeviceKey) {
  const key = signer ?? (await loadDeviceKey())
  const challenge = await callEdge('/auth/challenge', { method: 'POST' })
  const nonce = challenge.body.nonce
  if (challenge.status !== 200 || typeof nonce !== 'string') throw refused(challenge)
  return { nonce, publicKey: key.publicKeyHex, signature: await key.sign(message(nonce)) }
}

export interface SkrOwnershipProof {
  address: string
  signedMessage: Uint8Array
  signature: Uint8Array
}

export type ClaimResult =
  | { status: 'claimed'; handle: string }
  | { status: 'already_yours'; handle: string }
  /** This device key registered another handle earlier; a key has one handle. */
  | { status: 'key_has_name'; handle: string }
  /** The wallet that signed does not own `<handle>.skr` on mainnet. */
  | { status: 'skr_not_owner' }
  | { status: HandleReason }
  | { status: 'invalid'; rule: HandleProblem | null }

/**
 * Registers `handle` for this phone's device key. Two claims of one handle never both succeed.
 * `signer`: a key typed back from a recovery key, asked before it replaces this phone's own.
 */
export async function claimHandle(handle: string, skr?: SkrOwnershipProof, signer?: DeviceKey): Promise<ClaimResult> {
  const result = await claimWith(handle, skr, signer)
  // A key that has a name keeps it: the phone remembers, so a restore never writes over it.
  if (!signer && 'handle' in result) await rememberName(result.handle)
  return result
}

async function rememberName(handle: string): Promise<void> {
  try {
    await rememberDeviceKeyName((await loadDeviceKey()).publicKeyHex, handle)
  } catch {
    // Only a guard for a later restore: the claim itself stands.
  }
}

async function claimWith(handle: string, skr?: SkrOwnershipProof, signer?: DeviceKey): Promise<ClaimResult> {
  const proof = await signedProof((nonce) => SIGNED_MESSAGE.nameClaim(handle, nonce), signer)
  const base64 = skr ? getBase64Decoder() : null
  const body =
    base64 && skr
      ? {
          handle,
          ...proof,
          skr: {
            address: skr.address,
            message: base64.decode(skr.signedMessage),
            signature: base64.decode(skr.signature),
          },
        }
      : { handle, ...proof }
  const answer = await callEdge('/names', { body, method: 'POST' })
  const registered = typeof answer.body.handle === 'string' ? answer.body.handle : null
  if ((answer.status === 201 || answer.status === 200) && registered) {
    return answer.status === 201
      ? { handle: registered, status: 'claimed' }
      : { handle: registered, status: 'already_yours' }
  }
  if (answer.status === 403 && answer.body.error === 'skr_not_owner') {
    return { status: 'skr_not_owner' }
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

/** Issues a mainnet SIWS challenge bound to `handle` and this phone's device key, to prove `.skr` ownership. */
export async function requestSkrChallenge(handle: string): Promise<WalletChallenge> {
  const key = await loadDeviceKey()
  const answer = await callEdge('/seeker/challenge', {
    body: { for: { kind: 'device', publicKey: key.publicKeyHex }, handle },
    method: 'POST',
  })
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
 * nonce, so Edge knows that the wallet and the account both agreed.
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

/** The person's own tap: Edge checks the Genesis Token on mainnet and shows or hides the badge. */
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

const toHex = (bytes: Uint8Array) => Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')

/** An Edge without the route answers 404 for an unknown path, or 405 where a shorter path exists. */
export function routeMissing(answer: EdgeAnswer): boolean {
  return (
    (answer.status === 404 && answer.body.error === 'not_found') ||
    (answer.status === 405 && answer.body.error === 'method_not_allowed')
  )
}

export type InboxBinding = { status: 'bound'; boundAt: string } | { status: 'unsupported' }

/**
 * Links this account's @name to its messaging inbox on Lunko Edge. The device key and the messaging identity key sign
 * the same text, so Edge links a name
 * only to an inbox whose key this phone holds. Once the account has a recovery key, that key signs too
 * (`recovery`): a phone alone never moves the name to another inbox. `unsupported`: this Edge has no such
 * route yet.
 */
export async function bindInbox(
  handle: string,
  inboxId: string,
  signWithIdentity: (text: string) => Promise<Uint8Array>,
  recovery?: RecoveryEdgeKey,
  device?: DeviceKey,
): Promise<InboxBinding> {
  const key = device ?? (await loadDeviceKey())
  const challenge = await callEdge('/auth/challenge', { method: 'POST' })
  const nonce = challenge.body.nonce
  if (challenge.status !== 200 || typeof nonce !== 'string') throw refused(challenge)
  const text = SIGNED_MESSAGE.inboxBind(handle, inboxId, nonce)
  const answer = await callEdge('/inbox/bind', {
    body: {
      identitySignature: toHex(await signWithIdentity(text)),
      inboxId,
      nonce,
      publicKey: key.publicKeyHex,
      ...(recovery ? { recoveryKey: recovery.publicKeyHex, recoverySignature: recovery.sign(text) } : {}),
      signature: await key.sign(text),
    },
    method: 'POST',
  })
  if (routeMissing(answer)) return { status: 'unsupported' }
  if (answer.status !== 200 || typeof answer.body.boundAt !== 'string') throw refused(answer)
  return { boundAt: answer.body.boundAt, status: 'bound' }
}

/** Edge's answer to "is this inbox @handle's?": yes, no, or "this Edge cannot tell yet". */
export type InboxCheck = 'bound' | 'not_bound' | 'unsupported'

/** A check does not spend its challenge, so one serves the checks of a chat list for a while. */
const CHECK_CHALLENGE_MS = 90_000
let checkChallenge: { nonce: string; until: number } | null = null

async function checkNonce(): Promise<string> {
  if (checkChallenge && checkChallenge.until > Date.now()) return checkChallenge.nonce
  const challenge = await callEdge('/auth/challenge', { method: 'POST' })
  const nonce = challenge.body.nonce
  if (challenge.status !== 200 || typeof nonce !== 'string') throw refused(challenge)
  checkChallenge = { nonce, until: Date.now() + CHECK_CHALLENGE_MS }
  return nonce
}

/**
 * Whether `inboxId` is the messaging inbox of @handle. Edge answers only yes or no, only to an
 * account (the device key signs each question), and never says whose an inbox is, so nobody can
 * search names this way. The name and the inbox travel in the
 * body: hosting logs keep a request's path and its address, so a path would tell who looks for whom.
 */
export async function checkInboxOf(handle: string, inboxId: string, signal?: AbortSignal): Promise<InboxCheck> {
  // Signed as Edge reads the name: trimmed, without the @, lowercase.
  const name = handle.trim().replace(/^@/, '').toLowerCase()
  const ask = async () => {
    const key = await loadDeviceKey()
    const nonce = await checkNonce()
    const signature = await key.sign(SIGNED_MESSAGE.inboxCheck(name, inboxId, nonce))
    return callEdge('/names/inbox', {
      body: { handle: name, inboxId, nonce, publicKey: key.publicKeyHex, signature },
      method: 'POST',
      signal,
    })
  }
  let answer = await ask()
  if (answer.status === 401 && answer.body.error === 'expired_nonce') {
    checkChallenge = null
    answer = await ask()
  }
  if (routeMissing(answer)) return 'unsupported'
  if (answer.status === 400 && answer.body.error === 'invalid_handle') return 'not_bound'
  if (answer.status !== 200 || typeof answer.body.bound !== 'boolean') throw refused(answer)
  return answer.body.bound ? 'bound' : 'not_bound'
}

/**
 * «Findable by handle», as Edge keeps it with the account: off until the person turns it on. With
 * `findable` the person's tap sets it; without, the phone only reads it. Edge answers the state it now has.
 */
export async function findableOnEdge(findable?: boolean): Promise<boolean> {
  const state = findable === undefined ? 'read' : findable ? 'on' : 'off'
  const proof = await signedProof((nonce) => SIGNED_MESSAGE.findable(state, nonce))
  const answer = await callEdge('/names/findable', {
    body: findable === undefined ? proof : { ...proof, findable },
    method: 'POST',
  })
  if (answer.status !== 200 || typeof answer.body.findable !== 'boolean') throw refused(answer)
  return answer.body.findable
}

/**
 * A search by exact @name: the inbox of a person who turned on «Findable by handle», or nobody, with one
 * answer for every reason. The account's daily limit and a network's are told apart, so a person behind a
 * busy carrier is never told that they searched too much.
 */
export type NameFind =
  | { status: 'found'; handle: string; inboxId: string }
  | { status: 'not_found'; handle: string }
  | { status: 'limited' }
  | { status: 'network_limited' }

/** Past an account's minute Edge says to wait a minute at most: that is no day's limit. */
const MINUTE_LIMIT_SECONDS = 60

export async function findName(handle: string, signal?: AbortSignal): Promise<NameFind> {
  const name = normalizeHandle(handle)
  const proof = await signedProof((nonce) => SIGNED_MESSAGE.nameFind(name, nonce))
  // The name travels in the body only: hosting logs keep a request's path.
  const answer = await callEdge('/names/find', { body: { ...proof, handle: name }, method: 'POST', signal })
  if (answer.status === 429 && answer.body.error === 'network_limited') return { status: 'network_limited' }
  if (
    answer.status === 429 &&
    answer.body.error === 'rate_limited' &&
    (answer.retryAfter === null || answer.retryAfter > MINUTE_LIMIT_SECONDS)
  ) {
    return { status: 'limited' }
  }
  if (answer.status !== 200) throw refused(answer)
  const found = answer.body.inboxId
  if (typeof found === 'string' && /^[0-9a-f]{64}$/.test(found))
    return { handle: name, inboxId: found, status: 'found' }
  return { handle: name, status: 'not_found' }
}

export interface SeekerIdentity {
  seeker: boolean
  skr: string | null
  checkedAt: string | null
}

/** The badge and `.skr` name of @handle as Edge sees them now, checked again on mainnet. */
export async function fetchSeekerIdentity(handle: string, signal?: AbortSignal): Promise<SeekerIdentity> {
  const answer = await callEdge('/names/seeker', { body: { handle }, method: 'POST', signal })
  if (answer.status !== 200) throw refused(answer)
  return {
    checkedAt: typeof answer.body.checkedAt === 'string' ? answer.body.checkedAt : null,
    seeker: answer.body.seeker === true,
    skr: typeof answer.body.skr === 'string' ? answer.body.skr : null,
  }
}

/** Whether `address` is the wallet @handle bound with a SIWS signature. */
export async function isWalletBoundTo(handle: string, address: string, signal?: AbortSignal): Promise<boolean> {
  const answer = await callEdge('/names/wallet', { body: { address, handle }, method: 'POST', signal })
  if (answer.status !== 200 || typeof answer.body.bound !== 'boolean') throw refused(answer)
  return answer.body.bound
}

/**
 * Deletes this account on Lunko Edge: the @name, the link to
 * the messaging inbox and the bound wallet go at once. The name stays held from others for a fixed term,
 * so nobody can take it to pass for the person. Asking again is harmless.
 */
export async function deleteAccountOnEdge(handle: string): Promise<void> {
  const proof = await signedProof((nonce) => SIGNED_MESSAGE.accountDelete(handle, nonce))
  const answer = await callEdge('/account/delete', { body: { handle, ...proof }, method: 'POST' })
  if (answer.status !== 200 || answer.body.deleted !== true) throw refused(answer)
}

async function sha256Hex(text: string): Promise<string> {
  return toHex(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))))
}

/**
 * What Edge did with a report: kept it, or already keeps one from this account about this person from
 * the last 24 hours (after a lost answer, the same report sent again).
 */
export type ReportSent = 'received' | 'already_reported'

/**
 * Sends a report the person built and saw: only the messages they marked, as
 * they read them. The device key signs the report's digest, so Edge keeps the very text shown.
 * A refusal for "too many reports today" comes back as `EdgeBusyError`.
 */
export async function sendReport(report: string, reportedInboxId: string): Promise<ReportSent> {
  const digest = await sha256Hex(report)
  const proof = await signedProof((nonce) => SIGNED_MESSAGE.report(reportedInboxId, digest, nonce))
  const answer = await callEdge('/reports', { body: { report, ...proof }, method: 'POST' })
  if (answer.status === 201 && answer.body.received === true) return 'received'
  if (answer.status === 409 && answer.body.error === 'already_reported') return 'already_reported'
  throw refused(answer)
}

/** Screenshots make feedback up to 3 MB, and Edge waits for the team's chat before it answers. */
const FEEDBACK_TIMEOUT_MS = 45_000

/**
 * Sends feedback the person built and saw to the LUNKO team through Edge, which
 * forwards it and keeps none of it. The device key signs the digest of the very text shown. "Too much
 * today" and "the team's chat cannot be reached now" come back as `EdgeBusyError`.
 */
export async function sendFeedback(feedback: string): Promise<void> {
  const digest = await sha256Hex(feedback)
  const proof = await signedProof((nonce) => SIGNED_MESSAGE.feedback(digest, nonce))
  const answer = await callEdge('/feedback', {
    body: { feedback, ...proof },
    method: 'POST',
    timeoutMs: FEEDBACK_TIMEOUT_MS,
  })
  if (answer.status === 201 && answer.body.received === true) return
  throw refused(answer)
}
