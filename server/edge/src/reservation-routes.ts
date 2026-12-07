// Routes of the @name registry that the site and the app share: availability, the app's claim,
// site reservations with a Name Key, moving a name to the app, cards, and the Seeker check.
// The contract is README.md, sections "Name reservation" and "Seeker verification".

import type { IncomingMessage } from 'node:http'

import type { AuthenticationResponseJSON } from '@simplewebauthn/server'

import { checkChallenge, checkSignature, keySubject, parsePublicKey, SIGNED_MESSAGE } from './auth.ts'
import { TtlCache } from './cache.ts'
import type { EdgeConfig } from './config.ts'
import { HttpError, readJsonBody, sendJson, UpstreamError } from './http.ts'
import { handleRule, isReserved, parseHandle, parseNewHandle, type NameStore } from './names.ts'
import {
  authenticationOptions,
  authPurpose,
  registrationOptions,
  verifyAuthentication,
  verifyRegistration,
} from './passkeys.ts'
import { checkPow, createPow } from './pow.ts'
import {
  CARD_PATTERN,
  checkSession,
  clientHash,
  CODE_PATTERN,
  CODE_TTL_MS,
  codeHashOf,
  COLORS,
  createSession,
  deviceTag,
  isFounder,
  nameKeySubject,
  newCard,
  newCode,
  passkeySubject,
  reservationMessage,
  spentId,
  tokenHash,
  transferMessage,
  WATCH_PATTERN,
  waveOf,
  type CodeKind,
  type Color,
  type Reservation,
  type ReservationAction,
  type ReservationStore,
} from './reservations.ts'
import type { Route } from './route.ts'
import { createWalletChallenge, verifyWalletSignIn, type WalletSignIn } from './siws.ts'
import { findGenesisTokens, primarySkrName, resolveSkrName, type SolanaReader } from './solana-identity.ts'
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
  signedKey: (body: SignedBody, message: (nonce: string) => string) => { publicKey: Buffer; hex: string }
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
const ACTIONS_WITH_PASSKEY: ReservationAction[] = ['status', 'delete', 'transfer_code', 'seeker_code', 'seeker', 'transfer']

const conflict = (code: string, message: string) => new HttpError(409, code, message)

/** The one answer for "mainnet cannot be read right now": the app says "try again in a minute". */
const nameCheckUnavailable = () =>
  new HttpError(503, 'name_check_unavailable', 'the name cannot be checked right now; try again in a minute', {
    headers: { 'retry-after': String(SKR_FAILURE_TTL_MS / 1000) },
  })
const heldForSkrConflict = () => conflict('held_for_skr', 'this name is held for the owner of the same .skr name')
const isProof = (value: unknown) => value !== null && typeof value === 'object'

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
   * the answer is `503 name_check_unavailable`, and the name is not looked up again for a minute.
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

  /** Whether `handle` equals a registered `.skr` name while the hold lasts. */
  async function heldForSkr(handle: string): Promise<boolean> {
    if (!skrHoldOn(config.reservations.skrHoldUntil, now())) return false
    const held = await skrHolds.get(handle, SKR_HOLD_TTL_MS, async () => (await skrOwner(handle)) !== null)
    return held.value
  }

  /** A held name goes only to the wallet that owns `<name>.skr` now; the address is checked and forgotten. */
  async function requireSkrOwner(handle: string, proof: unknown): Promise<void> {
    if (!(await heldForSkr(handle))) return
    if (!isProof(proof)) throw heldForSkrConflict()
    const signIn = verifyWalletSignIn(proof as WalletSignIn, secret, site, now(), 'seeker')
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
    options: { device?: string; codeKind?: CodeKind; sharedNonce?: string } = {},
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
        checkSignature(publicKey, reservationMessage(action, nonce, { device: options.device }), proof.signature)
        if (options.sharedNonce === undefined && !(await spend(spentId('challenge', nonce), challengeExpiry(nonce)))) {
          throw conflict('nonce_used', 'this challenge was used already; ask for a new one')
        }
        return { subject: nameKeySubject(publicKey), kind, codeHash: null }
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
          authPurpose(action, options.device ?? null),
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
        const code = await reservations.code(codeHash)
        if (!code || code.kind !== options.codeKind) throw new HttpError(410, 'code_expired', 'this code expired; show a new QR')
        if (code.usedAt !== null) throw conflict('code_used', 'this code was used already')
        if (code.expiresAt <= now()) throw new HttpError(410, 'code_expired', 'this code expired; show a new QR')
        // The code proves the Name Key that asked for it, and only while that key still holds the
        // name: a code that outlived its reservation moves nothing, not a later reservation of the name.
        const reservation = code.handle ? await reservations.byHandle(code.handle) : null
        if (!reservation || reservation.subject !== code.subject) {
          throw new HttpError(404, 'no_reservation', 'this reservation no longer exists')
        }
        return { subject: code.subject, kind, codeHash }
      }
    }
  }

  async function reservationOf(subject: string): Promise<Reservation> {
    const reservation = await reservations.bySubject(subject)
    if (!reservation) throw new HttpError(404, 'no_reservation', 'this key holds no reservation')
    return reservation
  }

  function waveState(reservation: Reservation) {
    const wave = waveOf(reservation)
    return { wave, waveOpen: config.reservations.openWave > 0 && wave <= config.reservations.openWave }
  }

  async function issueCode(reservation: Reservation, kind: CodeKind, path: 'move' | 'seeker') {
    const { code, codeHash, watch } = newCode()
    const expiresAt = now() + CODE_TTL_MS
    await reservations.addCode({ codeHash, watch, kind, handle: reservation.handle, subject: reservation.subject, expiresAt })
    return { code, url: `${site.uri}/${path}#${code}`, expiresAt: new Date(expiresAt).toISOString(), watch }
  }

  const readBody = async (req: IncomingMessage, maxBytes: number) => {
    const body = await readJsonBody(req, maxBytes)
    return (body && typeof body === 'object' ? body : {}) as Record<string, unknown>
  }

  return [
    {
      method: 'GET',
      name: '/names/:handle',
      pattern: /^\/names\/([^/]{1,64})$/,
      handler: async ({ res, params }) => {
        const handle = parseHandle(decodeURIComponentSafe(params[0]))
        const state = await names.state(handle)
        if (state === 'taken') return sendJson(res, 200, { handle, available: false, reason: 'taken' })
        const rule = handleRule(handle)
        if (rule) throw new HttpError(400, 'invalid_handle', 'handle: a–z, digits and _, 4–20 characters, starts with a letter', { details: { rule } })
        if (isReserved(handle)) return sendJson(res, 200, { handle, available: false, reason: 'reserved' })
        if (state === 'look_alike') return sendJson(res, 200, { handle, available: false, reason: 'look_alike' })
        if (await heldForSkr(handle)) return sendJson(res, 200, { handle, available: false, reason: 'held_for_skr' })
        sendJson(res, 200, { handle, available: true })
      },
    },
    {
      method: 'POST',
      name: '/names',
      pattern: /^\/names$/,
      handler: async ({ req, res }) => {
        const body = (await readBody(req, 4096)) as SignedBody & { handle?: unknown; skr?: unknown }
        const handle = parseNewHandle(body.handle)
        const { publicKey, hex } = deps.signedKey(body, (nonce) => SIGNED_MESSAGE.nameClaim(handle, nonce))
        const service = config.auth.serviceKeys.has(hex)
        const subject = keySubject(publicKey)
        // Reserved names are kept for our own services (the demo bot's `mia_demo`).
        if (isReserved(handle) && !service) throw conflict('reserved', 'this name is reserved')
        // A name this key already holds answers `already_yours`, whatever the .skr hold says.
        if (!service && (await names.ownerOf(handle)) !== subject) await requireSkrOwner(handle, body.skr)
        const result = await names.claim(handle, subject)
        if (result.status === 'taken') throw conflict('taken', 'this name is taken')
        if (result.status === 'look_alike') throw conflict('look_alike', 'this name looks like a taken one')
        if (result.status === 'key_has_name') {
          return sendJson(res, 409, { error: 'key_has_name', message: 'this key already has a name', handle: result.handle })
        }
        sendJson(res, result.status === 'claimed' ? 201 : 200, { handle: result.handle, status: result.status })
      },
    },
    {
      method: 'GET',
      name: '/reservations/pow',
      pattern: /^\/reservations\/pow$/,
      handler: async ({ res }) => sendJson(res, 200, await createPow(secret, config.reservations.pow, now())),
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
        const action = ACTIONS_WITH_PASSKEY.find((candidate) => candidate === body.action)
        if (!action) throw new HttpError(400, 'invalid_action', `action: ${ACTIONS_WITH_PASSKEY.join(', ')}`)
        let device: string | null = null
        if (action === 'transfer') device = parsePublicKey(body.device).toString('hex')
        else if (body.device !== undefined) throw new HttpError(400, 'invalid_device', 'device: only to move a name')
        sendJson(res, 200, { options: await authenticationOptions(config.passkey, secret, now(), action, device) })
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
        if (isReserved(handle)) throw conflict('reserved', 'this name is reserved')
        const state = await names.state(handle)
        if (state === 'taken') throw conflict('taken', 'this name is taken')
        if (state === 'look_alike') throw conflict('look_alike', 'this name looks like a taken one')
        // The .skr hold too: a name that cannot be checked right now (503), or one held for a .skr
        // owner without the owner's sign-in, spends none of them.
        if ((await heldForSkr(handle)) && !isProof(body.skr)) throw heldForSkrConflict()

        const pow = await checkPow(secret, body.pow, now())
        if (!(await spend(spentId('pow', pow.nonce), pow.expiresAt))) {
          throw new HttpError(403, 'bot_check_failed', 'this check was used already; ask for a new one')
        }
        const key = (body.key && typeof body.key === 'object' ? body.key : {}) as Record<string, unknown>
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
        await requireSkrOwner(handle, body.skr)
        if (!(await reservations.count(clientHash(secret, deps.clientIp(req), now()), config.reservations.limitPerDay))) {
          throw new HttpError(429, 'limit_reached', 'too many reservations from this address today')
        }
        for (let attempt = 0; attempt < 3; attempt += 1) {
          const created = await reservations.create({
            handle,
            subject,
            keyKind: passkey ? 'passkey' : 'key',
            color,
            card: newCard(),
            referrer,
            passkey,
          })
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
          seeker: { verified: reservation.seekerVerifiedAt !== null, verifiedAt: reservation.seekerVerifiedAt },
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
        const proven = await prove(body.proof, 'delete', ['key', 'passkey', 'session'])
        if (!(await reservations.delete(proven.subject))) {
          throw new HttpError(404, 'no_reservation', 'this key holds no reservation')
        }
        sendJson(res, 200, { deleted: true })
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
        if (!waveState(reservation).waveOpen) throw conflict('wave_not_open', 'this wave is not open yet')
        sendJson(res, 201, await issueCode(reservation, 'transfer', 'move'))
      },
    },
    {
      method: 'GET',
      name: '/reservations/handoff/:watch',
      pattern: /^\/reservations\/handoff\/([^/]+)$/,
      handler: async ({ res, params }) => {
        const watch = params[0] ?? ''
        const code = WATCH_PATTERN.test(watch) ? await reservations.watch(watch) : null
        if (!code) throw new HttpError(404, 'not_found', 'no such code')
        const state = code.usedAt !== null ? 'used' : code.expiresAt <= now() ? 'expired' : 'waiting'
        sendJson(res, 200, {
          state,
          usedAt: code.usedAt !== null ? new Date(code.usedAt).toISOString() : null,
          device: code.deviceTag,
        })
      },
    },
    {
      method: 'POST',
      name: '/reservations/transfer',
      pattern: /^\/reservations\/transfer$/,
      handler: async ({ req, res }) => {
        const body = await readBody(req, 16 * 1024)
        const device = (body.device && typeof body.device === 'object' ? body.device : {}) as SignedBody
        const { publicKey: devicePublicKey, hex: deviceHex } = deps.signedKey(device, transferMessage)
        const nonce = device.nonce as string
        if (!(await spend(spentId('challenge', nonce), challengeExpiry(nonce)))) {
          throw conflict('nonce_used', 'this challenge was used already; ask for a new one')
        }
        const proven = await prove(body.proof, 'transfer', ['key', 'passkey', 'code'], {
          device: deviceHex,
          codeKind: 'transfer',
          sharedNonce: nonce,
        })
        const reservation = await reservationOf(proven.subject)
        if (!waveState(reservation).waveOpen) throw conflict('wave_not_open', 'this wave is not open yet')
        const result = await reservations.transfer({
          subject: proven.subject,
          device: keySubject(devicePublicKey),
          deviceTag: deviceTag(devicePublicKey),
          codeHash: proven.codeHash,
        })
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
          case 'code_used':
            throw conflict('code_used', 'this code was used already')
          case 'code_expired':
            throw new HttpError(410, 'code_expired', 'this code expired; show a new QR')
          case 'no_reservation':
            throw new HttpError(404, 'no_reservation', 'this key holds no reservation')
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
      handler: async ({ res }) => sendJson(res, 200, createWalletChallenge(secret, site, now(), 'seeker')),
    },
    {
      method: 'POST',
      name: '/seeker/verify',
      pattern: /^\/seeker\/verify$/,
      handler: async ({ req, res }) => {
        const body = await readBody(req, 16 * 1024)
        const wallet = (body.wallet && typeof body.wallet === 'object' ? body.wallet : {}) as WalletSignIn
        const signIn = verifyWalletSignIn(wallet, secret, site, now(), 'seeker')
        const proven = await prove(body.proof, 'seeker', ['key', 'passkey', 'session', 'code'], { codeKind: 'seeker' })
        const reservation = await reservationOf(proven.subject)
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
            throw new HttpError(410, 'code_expired', 'this code expired; show a new QR')
          case 'no_reservation':
            throw new HttpError(404, 'no_reservation', 'this key holds no reservation')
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
  ]
}

/** A path segment as text; a malformed escape is left as it is (and then refused as a name). */
function decodeURIComponentSafe(value: string | undefined): string {
  try {
    return decodeURIComponent(value ?? '')
  } catch {
    return value ?? ''
  }
}
