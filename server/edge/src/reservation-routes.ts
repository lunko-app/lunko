// Routes of the @name registry that the site and the app share: availability, the app's claim,
// site reservations with a Name Key, moving a name to the app, cards, the Seeker check and the
// Telegram link. The contract is README.md, sections "Name reservation", "Seeker verification" and
// "Telegram".

import type { IncomingMessage, ServerResponse } from 'node:http'

import type { AuthenticationResponseJSON } from '@simplewebauthn/server'

import { checkChallenge, checkSignature, parsePublicKey, SIGNED_MESSAGE } from './auth.ts'
import { TtlCache } from './cache.ts'
import type { EdgeConfig } from './config.ts'
import { HttpError, readJsonBody, sendJson, UpstreamError } from './http.ts'
import { handleRule, parseHandle, parseNewHandle, type ClaimResult, type NameStore } from './names.ts'
import { admitCount, giveBack, nameClaimCounters, secondsToMidnight, workOf, type Counted } from './network-limits.ts'
import {
  authenticationOptions,
  authPurpose,
  registrationOptions,
  verifyAuthentication,
  verifyRegistration,
} from './passkeys.ts'
import { checkPow, createPow, rampFactor } from './pow.ts'
import { reserveGroup } from './reserve.ts'
import {
  CARD_PATTERN,
  checkSession,
  clientBuckets,
  CODE_PATTERN,
  CODE_TTL_MS,
  codeHashOf,
  COLORS,
  createSession,
  dayOf,
  dayTotalHash,
  deviceTag,
  isFounder,
  moveBy,
  nameKeySubject,
  newCard,
  newCode,
  NO_LIMIT,
  passkeySubject,
  proofBinding,
  reservationMessage,
  spentId,
  networkHash,
  TELEGRAM_CODE_TTL_MS,
  tokenHash,
  transferMessage,
  WATCH_PATTERN,
  waveOf,
  type ClientBucket,
  type CodeKind,
  type ProofBinding,
  type CodeRecord,
  type Color,
  type Locale,
  type Reservation,
  type ReservationAction,
  type ReservationStore,
} from './reservations.ts'
import type { Route } from './route.ts'
import { createWalletChallenge, verifyWalletSignIn, type SignInBinding, type WalletSignIn } from './siws.ts'
import { findGenesisTokens, primarySkrName, resolveSkrName, type SolanaReader } from './solana-identity.ts'
import { telegramReady } from './telegram.ts'
import type { WalletStore } from './wallets.ts'

export interface RegistryDeps {
  config: EdgeConfig
  now: () => number
  names: NameStore
  reservations: ReservationStore
  wallets: WalletStore
  mainnet: SolanaReader
  clientIp: (req: IncomingMessage) => string
  /** One line per event: never a name, an address, a code or a key. */
  log: (line: string) => void
  /** Checks the challenge and the device signature over `message(nonce)`; returns the device key. */
  signedKey: (body: SignedBody, message: (nonce: string) => string) => { publicKey: Buffer; hex: string; nonce: string }
  /** The account a device key acts for; `401 device_revoked` for a revoked key (src/app.ts). */
  deviceAccount: (publicKey: Buffer) => Promise<string>
  /** Whether `subject` is still an account of its own: no other account lists it as a device (src/app.ts). */
  isOwnAccount: (subject: string) => Promise<boolean>
  /** Spends a device challenge, so a signed request acts once (`409 nonce_used` the second time). */
  spendChallenge: (nonce: string) => Promise<void>
  /**
   * Counts `count` Solana provider calls against the client's network in the limit every such call
   * shares; `429 rate_limited` past it. Here called once per lookup past Edge's copy, however many reads
   * it makes, never for a kept answer: a claim of a held `.skr` name looks up twice (the hold, then the
   * owner) and counts twice.
   */
  takeSolana: (req: IncomingMessage, count?: number) => void
}

export interface SignedBody {
  publicKey?: unknown
  nonce?: unknown
  signature?: unknown
}

type ProofKind = 'key' | 'passkey' | 'session' | 'code'

interface Proven {
  subject: string
  kind: ProofKind
  /** The one-time code that proved it, spent together with the action. */
  codeHash: string | null
}

/** A `.skr` name held back for its owner: cached ten minutes per name. */
const SKR_HOLD_TTL_MS = 10 * 60_000
/** A `.skr` lookup that failed is not tried again for a minute, and the answer says so. */
const SKR_FAILURE_TTL_MS = 60_000
/**
 * A `.skr` lookup that has no answer by then counts as failed: well inside the app's own 10 s limit,
 * so the app hears "try again in a minute" rather than "offline".
 */
export const SKR_LOOKUP_TIMEOUT_MS = 5_000
const ACTIONS_WITH_PASSKEY: ReservationAction[] = [
  'status',
  'delete',
  'transfer_code',
  'transfer_confirm',
  'seeker_code',
  'seeker',
  'transfer',
  'telegram',
  'backup_key',
]
/**
 * While reservations are off, a passkey still answers for what a person may always do with their
 * data: delete the reservation and turn the Telegram message off.
 */
const ACTIONS_WHILE_OFF: ReservationAction[] = ['delete', 'telegram']

const conflict = (code: string, message: string) => new HttpError(409, code, message)

/** The one answer for "mainnet cannot be read right now": the app says "try again in a minute". */
const nameCheckUnavailable = () =>
  new HttpError(503, 'name_check_unavailable', 'the name cannot be checked right now; try again in a minute', {
    headers: { 'retry-after': String(SKR_FAILURE_TTL_MS / 1000) },
  })
const heldForSkrConflict = () => conflict('held_for_skr', 'this name is held for the owner of the same .skr name')
const isProof = (value: unknown) => value !== null && typeof value === 'object'
const codeExpired = () => new HttpError(410, 'code_expired', 'this code expired; show a new QR')
const noReservation = () => new HttpError(404, 'no_reservation', 'this key holds no reservation')
const objectOf = (value: unknown) => (value && typeof value === 'object' ? value : {}) as Record<string, unknown>
/** A WebAuthn credential id as the browser gives it (base64url). */
const CREDENTIAL_ID_PATTERN = /^[A-Za-z0-9_-]{16,1366}$/

/** A failure named by its kind, never its message: `upstream_timeout`, `upstream_unavailable 429`, `SyntaxError`. */
function failureKind(error: unknown): string {
  if (error instanceof UpstreamError) return `${error.code} ${error.upstreamStatus}`
  if (error instanceof HttpError) return error.code
  return error instanceof Error ? error.name : 'unknown'
}

/** Whether names equal to `.skr` names are held at `now`: until `SKR_HOLD_UNTIL`, for good while it is unset. */
export function skrHoldOn(until: number | null, now: number): boolean {
  return until === null || now < until
}

/** The expiry (ms) written at the start of a device challenge. */
const challengeExpiry = (nonce: string) => Number(nonce.slice(0, 10)) * 1000

export function registryRoutes(deps: RegistryDeps): Route[] {
  const { config, names, reservations, wallets, mainnet } = deps
  const secret = config.auth.challengeSecret
  const site = config.wallet.signIn
  const now = () => deps.now()
  const nowSeconds = () => Math.floor(now() / 1000)
  const skrHolds = new TtlCache<boolean>(5000, deps.now)
  const skrFailures = new TtlCache<true>(5000, deps.now)
  const spend = (id: string, expiresAt: number) => reservations.spend(id, expiresAt)

  /**
   * The wallet that owns `<handle>.skr` now, or null. When mainnet cannot be read, however it fails,
   * the answer is `503 name_check_unavailable`, and the name is not looked up again for a minute. The
   * caller has counted the read in the shared mainnet limit.
   */
  async function skrOwner(handle: string): Promise<string | null> {
    if (skrFailures.peek(handle)) throw nameCheckUnavailable()
    try {
      return await resolveSkrName(mainnet, handle, nowSeconds(), SKR_LOOKUP_TIMEOUT_MS)
    } catch (error) {
      deps.log(`skr lookup failed ${failureKind(error)}`)
      skrFailures.set(handle, true, SKR_FAILURE_TTL_MS)
      throw nameCheckUnavailable()
    }
  }

  /**
   * Whether `handle` equals a registered `.skr` name while the hold lasts. Each answer, yes or no, is kept
   * ten minutes; a name not kept counts once for the asking network first, so a stream of new names from
   * one network stops at the limit every Solana provider call shares, not at Edge's provider credits.
   */
  async function heldForSkr(req: IncomingMessage, handle: string): Promise<boolean> {
    if (!skrHoldOn(config.reservations.skrHoldUntil, now())) return false
    if (skrFailures.peek(handle)) throw nameCheckUnavailable()
    if (skrHolds.peek(handle) === undefined) deps.takeSolana(req)
    const held = await skrHolds.get(handle, SKR_HOLD_TTL_MS, async () => (await skrOwner(handle)) !== null)
    return held.value
  }

  /**
   * A held name goes only to the wallet that owns `<name>.skr` now, signing in for this very name and
   * the key (`subject`) that takes it; the address is checked and forgotten.
   */
  async function requireSkrOwner(req: IncomingMessage, handle: string, proof: unknown, subject: string): Promise<void> {
    if (!(await heldForSkr(req, handle))) return
    if (!isProof(proof)) throw heldForSkrConflict()
    const signIn = verifyWalletSignIn(proof as WalletSignIn, secret, site, now(), 'seeker', { handle, subject })
    // Counted before the sign-in is spent: a network over the limit keeps its sign-in for a later try.
    deps.takeSolana(req)
    if (!(await wallets.spendNonce(signIn.nonce, signIn.nonceExpiresAt))) {
      throw conflict('nonce_used', 'this sign-in was used already; start again')
    }
    const owner = await skrOwner(handle)
    if (owner === null) return
    if (owner !== signIn.address) throw new HttpError(403, 'skr_not_owner', 'this wallet does not own the .skr name')
  }

  /** The Name Key (or session, or code) behind a request, for one action. */
  async function prove(
    value: unknown,
    action: ReservationAction,
    allowed: ProofKind[],
    options: { bind?: ProofBinding; codeKind?: CodeKind; sharedNonce?: string } = {},
  ): Promise<Proven> {
    const proof = (value && typeof value === 'object' ? value : {}) as Record<string, unknown>
    const kind = proof.kind as ProofKind
    if (!allowed.includes(kind)) {
      throw new HttpError(400, 'invalid_proof', `proof.kind: ${allowed.join(', ')}`)
    }
    switch (kind) {
      case 'key': {
        if (options.sharedNonce !== undefined && proof.nonce !== options.sharedNonce) {
          throw new HttpError(400, 'invalid_proof', 'proof.nonce: the same nonce the device signed')
        }
        const nonce = checkChallenge(proof.nonce, secret, now())
        const publicKey = parsePublicKey(proof.publicKey)
        checkSignature(publicKey, reservationMessage(action, nonce, options.bind), proof.signature)
        if (options.sharedNonce === undefined && !(await spend(spentId('challenge', nonce), challengeExpiry(nonce)))) {
          throw conflict('nonce_used', 'this challenge was used already; ask for a new one')
        }
        return { subject: await nameKeyOf(publicKey), kind, codeHash: null }
      }
      case 'passkey': {
        const response = proof.response as AuthenticationResponseJSON | undefined
        if (!response || typeof response !== 'object' || typeof response.id !== 'string') {
          throw new HttpError(400, 'invalid_proof', 'proof.response: the passkey answer')
        }
        const credential = await reservations.passkey(response.id)
        if (!credential) throw new HttpError(404, 'no_reservation', 'this key holds no reservation')
        const counter = await verifyAuthentication(
          response,
          credential,
          config.passkey,
          secret,
          now(),
          authPurpose(action, proofBinding(options.bind ?? {})),
          spend,
        )
        await reservations.setPasskeyCounter(credential.id, counter)
        return { subject: credential.subject, kind, codeHash: null }
      }
      case 'session':
        return { subject: checkSession(secret, proof.token, now()), kind, codeHash: null }
      case 'code': {
        if (typeof proof.code !== 'string' || !CODE_PATTERN.test(proof.code)) {
          throw new HttpError(400, 'invalid_proof', 'proof.code: the code from the QR')
        }
        const codeHash = codeHashOf(proof.code)
        const code = await liveCode(await reservations.code(codeHash), options.codeKind)
        return { subject: code.subject, kind, codeHash }
      }
    }
  }

  /**
   * The reservation subject a secret Name Key answers for: its own, or, for the backup key of a passkey
   * reservation, the passkey's. Once that reservation is gone (moved, deleted, lapsed) the backup key
   * answers for nothing, as the passkey does.
   */
  async function nameKeyOf(publicKey: Buffer): Promise<string> {
    const subject = nameKeySubject(publicKey)
    return (await reservations.primaryOf(subject)) ?? subject
  }

  /**
   * A one-time code of `kind` that still works: unused, unexpired, and the Name Key that asked for it
   * still holds the name. A code that outlived its reservation does nothing, not for a later
   * reservation of the same name either.
   */
  async function liveCode(
    code: CodeRecord | null,
    kind: CodeKind | undefined,
  ): Promise<CodeRecord & { handle: string }> {
    if (!code || code.kind !== kind) throw codeExpired()
    if (code.usedAt !== null || code.deviceSubject !== null) throw conflict('code_used', 'this code was used already')
    if (code.declinedAt !== null) throw conflict('code_declined', 'the move was declined on the page')
    if (code.expiresAt <= now()) throw codeExpired()
    const reservation = code.handle ? await reservations.byHandle(code.handle) : null
    if (!reservation || reservation.subject !== code.subject) {
      throw new HttpError(404, 'no_reservation', 'this reservation no longer exists')
    }
    return { ...code, handle: reservation.handle }
  }

  async function reservationOf(subject: string): Promise<Reservation> {
    const reservation = await reservations.bySubject(subject)
    if (!reservation) throw noReservation()
    return reservation
  }

  /** The daily counters of a client: its networks, narrowest first, then the day's total. */
  function bucketsOf(ip: string): ClientBucket[] {
    const { pow, limits } = config.reservations
    return [
      ...clientBuckets(secret, ip, now(), limits),
      {
        bucket: 'day',
        hash: dayTotalHash(secret, now()),
        limit: NO_LIMIT,
        rampFrom: pow.rampFrom,
        rampStep: pow.rampStep,
      },
    ]
  }

  /** How many times the usual work the next reservation from these counters costs: the most any asks. */
  async function workFor(buckets: readonly ClientBucket[], day: string): Promise<number> {
    const counts = await Promise.all(buckets.map((bucket) => reservations.counted(bucket.hash, day)))
    return Math.max(
      1,
      ...buckets.map((bucket, index) => rampFactor(counts[index] ?? 0, bucket.rampFrom, bucket.rampStep)),
    )
  }

  function requireWaveOpen(reservation: Reservation): void {
    if (!waveState(reservation).waveOpen) throw conflict('wave_not_open', 'this wave is not open yet')
  }

  /**
   * The name and the key a Seeker sign-in is for. The page and the app say which key will use it; a
   * session or a Seeker code brings its reservation's own name.
   */
  async function seekerBinding(body: Record<string, unknown>): Promise<SignInBinding> {
    const target = objectOf(body.for)
    if (!config.reservations.enabled && target.kind !== 'device') {
      throw new HttpError(400, 'invalid_for', 'for.kind: device')
    }
    switch (target.kind) {
      case 'device':
        return { handle: parseHandle(body.handle), subject: await deps.deviceAccount(parsePublicKey(target.publicKey)) }
      case 'key':
        return { handle: parseHandle(body.handle), subject: await nameKeyOf(parsePublicKey(target.publicKey)) }
      case 'passkey': {
        if (typeof target.id !== 'string' || !CREDENTIAL_ID_PATTERN.test(target.id)) {
          throw new HttpError(400, 'invalid_for', 'for.id: the passkey credential id')
        }
        return { handle: parseHandle(body.handle), subject: passkeySubject(target.id) }
      }
      case 'session': {
        const reservation = await reservationOf(checkSession(secret, target.token, now()))
        return { handle: reservation.handle, subject: reservation.subject }
      }
      case 'code': {
        if (typeof target.code !== 'string' || !CODE_PATTERN.test(target.code)) {
          throw new HttpError(400, 'invalid_for', 'for.code: the code from the QR')
        }
        const code = await liveCode(await reservations.code(codeHashOf(target.code)), 'seeker')
        return { handle: code.handle, subject: code.subject }
      }
      default:
        throw new HttpError(400, 'invalid_for', 'for.kind: device, key, passkey, session or code')
    }
  }

  /** The answer of a name that reached the app: its name and the founder number it keeps. */
  async function movedAnswer(handle: string) {
    const memberNo = await names.memberNo(handle)
    return { handle, memberNo, founder: memberNo !== null && isFounder(memberNo), status: 'transferred' as const }
  }

  /** A wave once opened for a reservation stays open, even if its invites drop later. */
  function waveState(reservation: Reservation) {
    const wave = waveOf(reservation)
    const reached = config.reservations.openWave > 0 && wave <= config.reservations.openWave
    return { wave, waveOpen: reservation.waveOpenedAt !== null || reached }
  }

  async function issueCode(reservation: Reservation, kind: 'transfer' | 'seeker', path: 'move' | 'seeker') {
    const { code, codeHash, watch } = newCode()
    const expiresAt = now() + CODE_TTL_MS
    await reservations.addCode({
      codeHash,
      watch,
      kind,
      handle: reservation.handle,
      subject: reservation.subject,
      expiresAt,
    })
    return { code, url: `${site.uri}/${path}#${code}`, expiresAt: new Date(expiresAt).toISOString(), watch }
  }

  /**
   * The app scanned a transfer code. The first scan ties the code to this device and waits for the page
   * with the Name Key to confirm; the app repeats the same request (with a fresh challenge) and hears
   * `waiting_confirmation` until the page answers. Only the device that scanned learns the outcome.
   */
  async function transferByCode(res: ServerResponse, value: unknown, device: string, tag: string): Promise<void> {
    if (typeof value !== 'string' || !CODE_PATTERN.test(value)) {
      throw new HttpError(400, 'invalid_proof', 'proof.code: the code from the QR')
    }
    const codeHash = codeHashOf(value)
    const code = await reservations.code(codeHash)
    if (!code || code.kind !== 'transfer') throw codeExpired()
    if (code.deviceSubject !== null) {
      if (code.deviceSubject !== device) throw conflict('code_used', 'this code was used already')
      if (code.declinedAt !== null) throw conflict('code_declined', 'the move was declined on the page')
      if (code.usedAt !== null) {
        const handle = await names.nameOf(device)
        if (!handle) throw codeExpired()
        return sendJson(res, 200, await movedAnswer(handle))
      }
      if (code.expiresAt <= now()) throw codeExpired()
      return sendJson(res, 202, {
        status: 'waiting_confirmation',
        handle: code.handle,
        device: code.deviceTag,
        expiresAt: new Date(code.expiresAt).toISOString(),
      })
    }
    const live = await liveCode(code, 'transfer')
    const reservation = await reservationOf(live.subject)
    requireWaveOpen(reservation)
    // A device that has a name already cannot take another: say so before the page is asked.
    if ((await names.nameOf(device)) !== null) throw conflict('key_has_name', 'this device already has a name')
    const scanned = await reservations.scan({
      codeHash,
      subject: live.subject,
      handle: live.handle,
      device,
      deviceTag: tag,
    })
    if (scanned.status !== 'waiting') {
      throw scanned.status === 'code_used' ? conflict('code_used', 'this code was used already') : codeExpired()
    }
    sendJson(res, 202, {
      status: 'waiting_confirmation',
      handle: live.handle,
      device: tag,
      expiresAt: new Date(scanned.expiresAt).toISOString(),
    })
  }

  const readBody = async (req: IncomingMessage, maxBytes: number) => {
    const body = await readJsonBody(req, maxBytes)
    return (body && typeof body === 'object' ? body : {}) as Record<string, unknown>
  }

  /** Whether a name can be claimed, and why not. */
  async function availability(req: IncomingMessage, rawHandle: unknown): Promise<object> {
    const handle = parseHandle(rawHandle)
    // The reserve answers before the registry is asked: a reserved name never costs a lookup.
    const group = reserveGroup(handle)
    if (group) return { handle, available: false, reason: 'reserved', group }
    const state = await names.state(handle)
    if (state === 'taken') return { handle, available: false, reason: 'taken' }
    const rule = handleRule(handle)
    if (rule)
      throw new HttpError(400, 'invalid_handle', 'handle: a–z, digits and _, 4–20 characters, starts with a letter', {
        details: { rule },
      })
    if (state === 'look_alike') return { handle, available: false, reason: 'look_alike' }
    if (await heldForSkr(req, handle)) return { handle, available: false, reason: 'held_for_skr' }
    return { handle, available: true }
  }

  /** Where a transfer code stands, for the page that shows it. */
  async function handoffState(rawWatch: unknown): Promise<object> {
    const watch = typeof rawWatch === 'string' ? rawWatch : ''
    const code = WATCH_PATTERN.test(watch) ? await reservations.watch(watch) : null
    if (!code) throw new HttpError(404, 'not_found', 'no such code')
    const state =
      code.usedAt !== null
        ? 'used'
        : code.declinedAt !== null
          ? 'declined'
          : code.expiresAt <= now()
            ? 'expired'
            : code.deviceSubject !== null
              ? 'confirm'
              : 'waiting'
    return {
      state,
      usedAt: code.usedAt !== null ? new Date(code.usedAt).toISOString() : null,
      device: code.deviceTag,
      expiresAt: new Date(code.expiresAt).toISOString(),
    }
  }

  return [
    {
      // The name in a JSON body: a path sits in the hosting provider's request log beside the IP.
      method: 'POST',
      name: '/names/check',
      pattern: /^\/names\/check$/,
      handler: async ({ req, res }) => sendJson(res, 200, await availability(req, (await readBody(req, 256)).handle)),
    },
    {
      // A new @name from the app (README «Names»). The device key signs it over a challenge that works
      // once. A key that holds a name already gets the same answer as before, and nothing is counted.
      // A new claim counts a UTC day per network in the registry: an IPv6 /64 is refused past its
      // share; past it an IPv4 address needs more proof of work (`GET /names/pow`) and is refused at
      // the cap. A claim without a proof of work stops where the work would grow, and is refused
      // outright with `NAME_POW=required`. Our own services' keys are not counted.
      method: 'POST',
      name: '/names',
      pattern: /^\/names$/,
      handler: async ({ req, res }) => {
        const body = (await readBody(req, 8192)) as SignedBody & { handle?: unknown; skr?: unknown; pow?: unknown }
        const handle = parseNewHandle(body.handle)
        const { publicKey, hex, nonce } = deps.signedKey(body, (challenge) =>
          SIGNED_MESSAGE.nameClaim(handle, challenge),
        )
        const service = config.auth.serviceKeys.has(hex)
        const subject = await deps.deviceAccount(publicKey)
        await deps.spendChallenge(nonce)
        const own = await names.nameOf(subject)
        if (own !== null) {
          return answerClaim(
            res,
            own === handle ? { status: 'already_yours', handle } : { status: 'key_has_name', handle: own },
          )
        }
        // The proof of work is checked first, when it comes: it costs a bot more than it costs Edge.
        const pow = service || body.pow === undefined ? null : await checkPow(secret, body.pow, now())
        if (pow === null && !service && config.names.pow === 'required') {
          throw new HttpError(403, 'bot_check_failed', 'a new name needs a check first; ask for one')
        }
        // Reserved names are kept for our own services (the demo bot's `mia_demo`).
        if (!service) {
          if (reserveGroup(handle)) throw conflict('reserved', 'this name is reserved')
          await requireSkrOwner(req, handle, body.skr, subject)
        }
        let count: Counted | null = null
        if (!service) {
          const counters = nameClaimCounters(secret, deps.clientIp(req), now(), config.names.claimsPerDay, pow !== null)
          if (pow !== null) {
            // A crowd may grow while the phone solves: one doubling of slack, then a fresh check.
            if (pow.work * 2 < (await workOf(reservations, counters, now()))) {
              throw new HttpError(403, 'bot_check_failed', 'this check is out of date; ask for a new one')
            }
            if (!(await spend(spentId('pow', pow.nonce), pow.expiresAt))) {
              throw new HttpError(403, 'bot_check_failed', 'this check was used already; ask for a new one')
            }
          }
          count = await admitCount(reservations, counters, now(), {
            code: 'limit_reached',
            message: 'too many new names from this network today',
          })
        }
        // A claim that makes no new name gives its count back.
        let made = false
        try {
          const result = await names.claim(handle, subject)
          made = result.status === 'claimed'
          answerClaim(res, result)
        } finally {
          if (count !== null && !made) await giveBack(reservations, count, deps.log)
        }
      },
    },
    {
      // The proof of work of a new @name: the more names the client's networks claimed today, the more.
      method: 'GET',
      name: '/names/pow',
      pattern: /^\/names\/pow$/,
      handler: async ({ req, res }) => {
        const counters = nameClaimCounters(secret, deps.clientIp(req), now(), config.names.claimsPerDay, true)
        const work = await workOf(reservations, counters, now())
        sendJson(res, 200, await createPow(secret, config.reservations.pow, now(), work))
      },
    },
    {
      method: 'GET',
      name: '/reservations/pow',
      pattern: /^\/reservations\/pow$/,
      handler: async ({ req, res }) => {
        // The client's networks and the day's total set the work: a crowd or a flood makes it harder.
        const work = await workFor(bucketsOf(deps.clientIp(req)), dayOf(now()))
        sendJson(res, 200, await createPow(secret, config.reservations.pow, now(), work))
      },
    },
    {
      method: 'POST',
      name: '/reservations/passkey/options',
      pattern: /^\/reservations\/passkey\/options$/,
      handler: async ({ req, res }) => {
        const body = await readBody(req, 1024)
        const locale = body.locale === 'en' ? 'en' : 'uk'
        sendJson(res, 200, { options: await registrationOptions(config.passkey, secret, now(), locale) })
      },
    },
    {
      method: 'POST',
      name: '/reservations/passkey/challenge',
      pattern: /^\/reservations\/passkey\/challenge$/,
      handler: async ({ req, res }) => {
        const body = await readBody(req, 1024)
        const allowed = config.reservations.enabled ? ACTIONS_WITH_PASSKEY : ACTIONS_WHILE_OFF
        const action = allowed.find((candidate) => candidate === body.action)
        if (!action) throw new HttpError(400, 'invalid_action', `action: ${allowed.join(', ')}`)
        // A proof that moves a name is bound to the device it moves to.
        let bind: ProofBinding = {}
        if (action === 'transfer') bind = { device: parsePublicKey(body.device).toString('hex') }
        else if (body.device !== undefined) throw new HttpError(400, 'invalid_device', 'device: only to move a name')
        sendJson(res, 200, {
          options: await authenticationOptions(config.passkey, secret, now(), action, proofBinding(bind)),
        })
      },
    },
    {
      method: 'POST',
      name: '/reservations',
      pattern: /^\/reservations$/,
      handler: async ({ req, res }) => {
        const body = await readBody(req, 32 * 1024)
        const handle = parseNewHandle(body.handle)
        const color = COLORS.find((candidate) => candidate === body.color) as Color | undefined
        if (!color) throw new HttpError(400, 'invalid_color', `color: ${COLORS.join(', ')}`)
        const referrer = typeof body.referrer === 'string' && CARD_PATTERN.test(body.referrer) ? body.referrer : null
        // Cheap answers first, so that a taken name does not spend the visitor's proofs.
        if (reserveGroup(handle)) throw conflict('reserved', 'this name is reserved')
        const state = await names.state(handle)
        if (state === 'taken') throw conflict('taken', 'this name is taken')
        if (state === 'look_alike') throw conflict('look_alike', 'this name looks like a taken one')
        // The .skr hold too: a name that cannot be checked right now (503), or one held for a .skr
        // owner without the owner's sign-in, spends none of them.
        if ((await heldForSkr(req, handle)) && !isProof(body.skr)) throw heldForSkrConflict()

        const pow = await checkPow(secret, body.pow, now())
        const day = dayOf(now())
        const ip = deps.clientIp(req)
        const buckets = bucketsOf(ip)
        // A crowd may grow while a visitor solves: one doubling of slack, then a fresh check.
        if (pow.work * 2 < (await workFor(buckets, day))) {
          throw new HttpError(403, 'bot_check_failed', 'this check is out of date; ask for a new one')
        }
        if (!(await spend(spentId('pow', pow.nonce), pow.expiresAt))) {
          throw new HttpError(403, 'bot_check_failed', 'this check was used already; ask for a new one')
        }
        const key = objectOf(body.key)
        let subject: string
        let passkey: { id: string; publicKey: Uint8Array; counter: number } | null = null
        if (key.kind === 'key') {
          const nonce = checkChallenge(key.nonce, secret, now())
          const publicKey = parsePublicKey(key.publicKey)
          checkSignature(publicKey, reservationMessage('reserve', nonce, { handle }), key.signature)
          if (!(await spend(spentId('challenge', nonce), challengeExpiry(nonce)))) {
            throw conflict('nonce_used', 'this challenge was used already; ask for a new one')
          }
          subject = nameKeySubject(publicKey)
        } else if (key.kind === 'passkey') {
          passkey = await verifyRegistration(key.response, config.passkey, secret, now(), spend)
          subject = passkeySubject(passkey.id)
        } else {
          throw new HttpError(400, 'invalid_key', 'key.kind: key or passkey')
        }
        await requireSkrOwner(req, handle, body.skr, subject)
        // Counted in every bucket, or in none.
        const over = await reservations.admit(buckets, day)
        if (over !== null) {
          deps.log(`reservation limit reached ${buckets[over]?.bucket ?? 'day'}`)
          throw new HttpError(429, 'limit_reached', 'too many reservations from this network today', {
            headers: { 'retry-after': String(secondsToMidnight(now())) },
          })
        }
        // A reservation that is not made gives its counts back (a gap in member numbers stays: fine).
        let made = false
        try {
          for (let attempt = 0; attempt < 3; attempt += 1) {
            const created = await reservations.create({
              handle,
              subject,
              keyKind: passkey ? 'passkey' : 'key',
              color,
              card: newCard(),
              referrer,
              network: networkHash(secret, ip),
              passkey,
            })
            if (created.status === 'created') made = true
            switch (created.status) {
              case 'created': {
                const reservation = created.reservation
                return sendJson(res, 201, {
                  handle: reservation.handle,
                  memberNo: reservation.memberNo,
                  founder: isFounder(reservation.memberNo),
                  color: reservation.color,
                  card: reservation.card,
                  keyKind: reservation.keyKind,
                  wave: waveOf(reservation),
                })
              }
              case 'card_in_use':
                continue
              case 'taken':
                throw conflict('taken', 'this name is taken')
              case 'look_alike':
                throw conflict('look_alike', 'this name looks like a taken one')
              case 'key_has_reservation':
              case 'passkey_in_use':
                throw conflict('key_has_reservation', 'this key already holds a reservation')
            }
          }
          throw new HttpError(503, 'try_again', 'try again')
        } finally {
          if (!made)
            await reservations.release(
              buckets.map((bucket) => bucket.hash),
              day,
            )
        }
      },
    },
    {
      method: 'POST',
      name: '/reservations/status',
      pattern: /^\/reservations\/status$/,
      handler: async ({ req, res }) => {
        const body = await readBody(req, 16 * 1024)
        const proven = await prove(body.proof, 'status', ['key', 'passkey', 'session'])
        const reservation = await reservationOf(proven.subject)
        const session = proven.kind === 'session' ? null : createSession(secret, proven.subject, now())
        sendJson(res, 200, {
          handle: reservation.handle,
          memberNo: reservation.memberNo,
          founder: isFounder(reservation.memberNo),
          color: reservation.color,
          card: reservation.card,
          keyKind: reservation.keyKind,
          invites: reservation.invites,
          ...waveState(reservation),
          moveBy: moveBy(reservation),
          seeker: { verified: reservation.seekerVerifiedAt !== null, verifiedAt: reservation.seekerVerifiedAt },
          telegram: { connected: reservation.telegram },
          backupKey: reservation.backupKey,
          createdAt: reservation.createdAt,
          ...(session ? { session } : {}),
        })
      },
    },
    {
      method: 'POST',
      name: '/reservations/delete',
      pattern: /^\/reservations\/delete$/,
      handler: async ({ req, res }) => {
        const body = await readBody(req, 16 * 1024)
        // Only a fresh proof of the Name Key deletes: a session left open on a shared screen does not.
        const proven = await prove(body.proof, 'delete', ['key', 'passkey'])
        if (!(await reservations.delete(proven.subject))) throw noReservation()
        sendJson(res, 200, { deleted: true })
      },
    },
    {
      method: 'POST',
      name: '/reservations/backup-key',
      pattern: /^\/reservations\/backup-key$/,
      handler: async ({ req, res }) => {
        const body = await readBody(req, 16 * 1024)
        // The key to add answers first, so a wrong one spends no passkey proof. `key: null` removes it.
        let backup: string | null = null
        let nonce: string | null = null
        if (body.key !== null) {
          const key = objectOf(body.key)
          if (key.kind !== 'key')
            throw new HttpError(400, 'invalid_key', 'key.kind: key; or key: null to remove the backup key')
          nonce = checkChallenge(key.nonce, secret, now())
          const publicKey = parsePublicKey(key.publicKey)
          checkSignature(publicKey, reservationMessage('backup_key', nonce), key.signature)
          backup = nameKeySubject(publicKey)
        }
        // Only a fresh passkey proof: neither a session nor the backup key adds, replaces or removes it.
        const proven = await prove(body.proof, 'backup_key', ['passkey'])
        if (nonce !== null && !(await spend(spentId('challenge', nonce), challengeExpiry(nonce)))) {
          throw conflict('nonce_used', 'this challenge was used already; ask for a new one')
        }
        switch (await reservations.setBackup({ subject: proven.subject, backup })) {
          case 'set':
            return sendJson(res, 200, { backupKey: true })
          case 'removed':
            return sendJson(res, 200, { backupKey: false })
          case 'key_has_reservation':
            throw conflict('key_has_reservation', 'this key already holds a reservation or backs up another one')
          case 'no_reservation':
            throw noReservation()
        }
      },
    },
    {
      method: 'POST',
      name: '/reservations/transfer-code',
      pattern: /^\/reservations\/transfer-code$/,
      handler: async ({ req, res }) => {
        const body = await readBody(req, 16 * 1024)
        const proven = await prove(body.proof, 'transfer_code', ['key', 'passkey'])
        const reservation = await reservationOf(proven.subject)
        requireWaveOpen(reservation)
        sendJson(res, 201, await issueCode(reservation, 'transfer', 'move'))
      },
    },
    {
      // The watch token in a JSON body: whoever holds it can follow the code, so it stays out of request logs.
      method: 'POST',
      name: '/reservations/handoff',
      pattern: /^\/reservations\/handoff$/,
      handler: async ({ req, res }) => sendJson(res, 200, await handoffState((await readBody(req, 256)).watch)),
    },
    {
      method: 'POST',
      name: '/reservations/transfer',
      pattern: /^\/reservations\/transfer$/,
      handler: async ({ req, res }) => {
        const body = await readBody(req, 16 * 1024)
        const device = objectOf(body.device) as SignedBody
        const { publicKey: devicePublicKey, hex: deviceHex } = deps.signedKey(device, transferMessage)
        const nonce = device.nonce as string
        if (!(await spend(spentId('challenge', nonce), challengeExpiry(nonce)))) {
          throw conflict('nonce_used', 'this challenge was used already; ask for a new one')
        }
        const deviceSubject = await deps.deviceAccount(devicePublicKey)
        const proof = objectOf(body.proof)
        if (proof.kind === 'code') {
          return transferByCode(res, proof.code, deviceSubject, deviceTag(devicePublicKey))
        }
        // The Name Key itself (a secret key or a passkey on this phone) moves the name at once.
        const proven = await prove(proof, 'transfer', ['key', 'passkey'], {
          bind: { device: deviceHex },
          sharedNonce: nonce,
        })
        const reservation = await reservationOf(proven.subject)
        requireWaveOpen(reservation)
        const result = await reservations.transfer({ subject: proven.subject, device: deviceSubject })
        switch (result.status) {
          case 'transferred':
            return sendJson(res, 200, {
              handle: result.reservation.handle,
              memberNo: result.reservation.memberNo,
              founder: isFounder(result.reservation.memberNo),
              status: 'transferred',
            })
          case 'key_has_name':
            throw conflict('key_has_name', 'this device already has a name')
          case 'no_reservation':
            throw noReservation()
        }
      },
    },
    {
      method: 'POST',
      name: '/reservations/transfer/confirm',
      pattern: /^\/reservations\/transfer\/confirm$/,
      handler: async ({ req, res }) => {
        const body = await readBody(req, 16 * 1024)
        if (typeof body.accept !== 'boolean') throw new HttpError(400, 'invalid_accept', 'accept: true or false')
        const watch = typeof body.watch === 'string' && WATCH_PATTERN.test(body.watch) ? body.watch : null
        if (!watch) throw new HttpError(400, 'invalid_watch', 'watch: the id from the transfer code')
        // Only a fresh proof of the Name Key gives the name to a phone: a session left open does not.
        const proven = await prove(body.proof, 'transfer_confirm', ['key', 'passkey'])
        const reservation = await reservationOf(proven.subject)
        requireWaveOpen(reservation)
        if (body.accept) {
          // The phone may have joined another account since it scanned: the name would go to a key that
          // acts for that account, and so to nobody. It stays with its Name Key.
          const code = await reservations.watch(watch)
          if (
            code?.kind === 'transfer' &&
            code.subject === proven.subject &&
            code.deviceSubject !== null &&
            !(await deps.isOwnAccount(code.deviceSubject))
          ) {
            throw conflict('key_has_name', 'this device already has a name')
          }
        }
        const result = await reservations.confirm({
          subject: proven.subject,
          handle: reservation.handle,
          watch,
          accept: body.accept,
        })
        switch (result.status) {
          case 'transferred':
            deps.log('reservation moved by code')
            return sendJson(res, 200, {
              status: 'transferred',
              handle: result.reservation.handle,
              memberNo: result.reservation.memberNo,
              founder: isFounder(result.reservation.memberNo),
              device: result.deviceTag,
            })
          case 'declined':
            return sendJson(res, 200, { status: 'declined', device: result.deviceTag })
          case 'no_code':
            throw new HttpError(404, 'not_found', 'no such code')
          case 'not_scanned':
            throw conflict('not_scanned', 'no phone has scanned this code yet')
          case 'code_used':
            throw conflict('code_used', 'this code was used already')
          case 'code_expired':
            throw codeExpired()
          case 'key_has_name':
            throw conflict('key_has_name', 'this device already has a name')
          case 'no_reservation':
            throw noReservation()
        }
      },
    },
    {
      method: 'GET',
      name: '/cards/:code',
      pattern: /^\/cards\/([^/]+)$/,
      handler: async ({ res, params }) => {
        const card = params[0] ?? ''
        const reservation = CARD_PATTERN.test(card) ? await reservations.byCard(card) : null
        if (!reservation) throw new HttpError(404, 'no_card', 'no such card')
        sendJson(res, 200, {
          handle: reservation.handle,
          color: reservation.color,
          memberNo: reservation.memberNo,
          founder: isFounder(reservation.memberNo),
        })
      },
    },
    {
      method: 'POST',
      name: '/seeker/challenge',
      pattern: /^\/seeker\/challenge$/,
      handler: async ({ req, res }) => {
        const binding = await seekerBinding(await readBody(req, 4096))
        sendJson(res, 200, createWalletChallenge(secret, site, now(), 'seeker', binding))
      },
    },
    {
      method: 'POST',
      name: '/seeker/verify',
      pattern: /^\/seeker\/verify$/,
      handler: async ({ req, res }) => {
        const body = await readBody(req, 16 * 1024)
        // Counted before any proof or sign-in is spent: over the limit, they stay good for a later try.
        deps.takeSolana(req)
        const proven = await prove(body.proof, 'seeker', ['key', 'passkey', 'session', 'code'], { codeKind: 'seeker' })
        const reservation = await reservationOf(proven.subject)
        // The sign-in counts only for the name and the key it was issued for.
        const binding = { handle: reservation.handle, subject: proven.subject }
        const signIn = verifyWalletSignIn(objectOf(body.wallet) as WalletSignIn, secret, site, now(), 'seeker', binding)
        if (!(await wallets.spendNonce(signIn.nonce, signIn.nonceExpiresAt))) {
          throw conflict('nonce_used', 'this sign-in was used already; start again')
        }
        const mints = await findGenesisTokens(mainnet, signIn.address)
        // No token: nothing is stored, and a Seeker code stays valid for another wallet.
        if (mints.length === 0) return sendJson(res, 200, { seeker: false, reason: 'no_token' })
        const result = await reservations.verifySeeker({
          subject: proven.subject,
          tokenHashes: mints.map((mint) => tokenHash(secret, mint)),
          codeHash: proven.codeHash,
        })
        switch (result.status) {
          case 'verified': {
            const primary = await primarySkrName(mainnet, signIn.address, nowSeconds())
            const name = primary ? primary.replace(/\.skr$/, '') : null
            return sendJson(res, 200, {
              seeker: true,
              verifiedAt: result.verifiedAt,
              wave: 1,
              skr: name ? { name, matchesHandle: name === reservation.handle } : null,
            })
          }
          case 'token_in_use':
            throw conflict('token_in_use', 'this Genesis Token already verified another reservation')
          case 'code_used':
            throw conflict('code_used', 'this code was used already')
          case 'code_expired':
            throw codeExpired()
          case 'no_reservation':
            throw noReservation()
        }
      },
    },
    {
      method: 'POST',
      name: '/seeker/code',
      pattern: /^\/seeker\/code$/,
      handler: async ({ req, res }) => {
        const body = await readBody(req, 16 * 1024)
        const proven = await prove(body.proof, 'seeker_code', ['key', 'passkey', 'session'])
        const reservation = await reservationOf(proven.subject)
        sendJson(res, 201, await issueCode(reservation, 'seeker', 'seeker'))
      },
    },
    {
      method: 'POST',
      name: '/telegram/link',
      pattern: /^\/telegram\/link$/,
      handler: async ({ req, res }) => {
        const body = await readBody(req, 16 * 1024)
        // Before any proof is spent: while the bot has no token, the page says "not yet".
        if (!telegramReady(config.telegram)) {
          throw new HttpError(503, 'telegram_not_ready', 'Telegram messages are not available yet')
        }
        const locale: Locale = body.locale === 'en' ? 'en' : 'uk'
        const proven = await prove(body.proof, 'telegram', ['key', 'passkey', 'session'])
        const reservation = await reservationOf(proven.subject)
        // The link carries a one-time code only: never the name, never the key.
        const { code, codeHash, watch } = newCode()
        const expiresAt = now() + TELEGRAM_CODE_TTL_MS
        await reservations.addCode({
          codeHash,
          watch,
          kind: 'telegram',
          handle: reservation.handle,
          subject: reservation.subject,
          expiresAt,
          locale,
        })
        sendJson(res, 201, {
          url: `https://t.me/${config.telegram.username}?start=${code}`,
          expiresAt: new Date(expiresAt).toISOString(),
          watch,
        })
      },
    },
    {
      method: 'POST',
      name: '/telegram/unlink',
      pattern: /^\/telegram\/unlink$/,
      handler: async ({ req, res }) => {
        const body = await readBody(req, 16 * 1024)
        const proven = await prove(body.proof, 'telegram', ['key', 'passkey', 'session'])
        await reservationOf(proven.subject)
        await reservations.telegramUnlink(proven.subject)
        sendJson(res, 200, { connected: false })
      },
    },
  ]
}

/** The answer to a claim: 201 for a new name, 200 for the key's own, 409 with the reason otherwise. */
function answerClaim(res: ServerResponse, result: ClaimResult): void {
  if (result.status === 'taken') throw conflict('taken', 'this name is taken')
  if (result.status === 'look_alike') throw conflict('look_alike', 'this name looks like a taken one')
  if (result.status === 'key_has_name') {
    return sendJson(res, 409, { error: 'key_has_name', message: 'this key already has a name', handle: result.handle })
  }
  sendJson(res, result.status === 'claimed' ? 201 : 200, { handle: result.handle, status: result.status })
}
