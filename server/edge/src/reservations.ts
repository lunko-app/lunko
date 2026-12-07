// Site reservations of @names. A reservation is bound to a Name Key: a secret Ed25519 key that the
// browser makes and the person saves, or a passkey. Its name lives in the one registry
// (`edge.names`), owned by the Name Key's subject, so the app never hands it to anyone else; moving
// it to the app gives it to the device key and deletes the reservation.
//
// Stored: the name, a hash of the Name Key (or the passkey's credential id and public key), the
// member number, the colour, the card code, an invite count, and after a Seeker check its time and a
// keyed hash of the Genesis Token. Never an e-mail, a phone number, a wallet address, an X account
// or the secret key. Codes are stored as hashes, each with the Name Key that asked for it; a client
// address only as a keyed hash per day.

import { createHash, createHmac, randomBytes, randomInt, timingSafeEqual } from 'node:crypto'

import postgres from 'postgres'

import { HttpError } from './http.ts'
import { MemoryNameStore, skeleton } from './names.ts'

/**
 * The colours a card may take: brand accents from the token file, all but amber (the caution
 * colour). The one list of them: the database checks only the form of a colour name, so a new one
 * needs no migration, and a test keeps every name here an accent of the tokens.
 */
export const COLORS = ['lime', 'pulse', 'iris', 'coral', 'sun', 'quiet'] as const
export type Color = (typeof COLORS)[number]

/** The first 10 000 members are founders (G-05). */
export const FOUNDER_LIMIT = 10_000
/** A QR code for moving a name or checking a Seeker lives two minutes. */
export const CODE_TTL_MS = 2 * 60_000
/** After a code expires, its watcher still learns its end for ten minutes. */
export const WATCH_KEEP_MS = 10 * 60_000
export const SESSION_TTL_MS = 10 * 60_000
export const PASSKEY_CHALLENGE_TTL_MS = 2 * 60_000
/** Client hashes for the daily limit are kept seven days (PRIVACY). */
export const CLIENT_HASH_DAYS = 7

export type KeyKind = 'key' | 'passkey'
export type CodeKind = 'transfer' | 'seeker'
export type ReservationAction = 'reserve' | 'status' | 'delete' | 'transfer_code' | 'seeker_code' | 'seeker' | 'transfer'

export interface Reservation {
  handle: string
  /** The Name Key's subject: `n1_…` for a secret key, `p1_…` for a passkey. */
  subject: string
  keyKind: KeyKind
  memberNo: number
  color: Color
  card: string
  invites: number
  seekerVerifiedAt: string | null
  createdAt: string
}

export interface StoredPasskey {
  id: string
  publicKey: Uint8Array
  counter: number
  subject: string
}

export interface NewReservation {
  handle: string
  subject: string
  keyKind: KeyKind
  color: Color
  card: string
  /** The card code of the invite, if any. Unknown codes change nothing. */
  referrer: string | null
  passkey: { id: string; publicKey: Uint8Array; counter: number } | null
}

export type CreateResult =
  | { status: 'created'; reservation: Reservation }
  | { status: 'taken' | 'look_alike' | 'key_has_reservation' | 'card_in_use' | 'passkey_in_use' }

export interface CodeRecord {
  kind: CodeKind
  /** The reserved name; null once the code moved it. */
  handle: string | null
  /** The Name Key that asked for the code: it works only while this key holds the name. */
  subject: string
  expiresAt: number
  usedAt: number | null
  deviceTag: string | null
}

export interface NewCode {
  codeHash: string
  watch: string
  kind: CodeKind
  handle: string
  /** The Name Key that asks for the code. */
  subject: string
  expiresAt: number
}

export type TransferResult =
  | { status: 'transferred'; reservation: Reservation }
  | { status: 'no_reservation' | 'key_has_name' | 'code_used' | 'code_expired' }

export type SeekerResult =
  | { status: 'verified'; verifiedAt: string }
  | { status: 'no_reservation' | 'token_in_use' | 'code_used' | 'code_expired' }

export interface ReservationStore {
  readonly kind: 'memory' | 'postgres'
  /** Spends a single-use id (a hash of a challenge or a proof of work); false when spent before. */
  spend(id: string, expiresAt: number): Promise<boolean>
  /** Counts one reservation for a client (a keyed hash for today); false once over `limit`. */
  count(clientHash: string, limit: number): Promise<boolean>
  /** Atomic with the registry: the name, a look-alike or the key already taken refuse it. */
  create(input: NewReservation): Promise<CreateResult>
  bySubject(subject: string): Promise<Reservation | null>
  byHandle(handle: string): Promise<Reservation | null>
  byCard(card: string): Promise<Reservation | null>
  passkey(id: string): Promise<StoredPasskey | null>
  setPasskeyCounter(id: string, counter: number): Promise<void>
  /** Deletes the reservation, frees its name and drops its pending codes. */
  delete(subject: string): Promise<boolean>
  /** A code for the reservation `subject` holds as `handle`; spent only while that is still so. */
  addCode(input: NewCode): Promise<void>
  code(codeHash: string): Promise<CodeRecord | null>
  /** A code by its watch id, while its watcher may still ask. */
  watch(watch: string): Promise<CodeRecord | null>
  /** Gives the name to the device key and deletes the reservation; spends the code if one is given. */
  transfer(input: { subject: string; device: string; deviceTag: string; codeHash: string | null }): Promise<TransferResult>
  /** Records a Seeker check with the first token hash no other reservation holds. */
  verifySeeker(input: { subject: string; tokenHashes: string[]; codeHash: string | null }): Promise<SeekerResult>
  /** Closes the database connection, if any. */
  close?(): Promise<void>
}

// ---------------------------------------------------------------------------------------------
// Keys, tokens and hashes. Only Node's crypto: HMAC-SHA-256, SHA-256 and random bytes.

const hmac = (secret: Buffer, text: string) => createHmac('sha256', secret).update(text).digest()

/** The subject of a secret Name Key: a hash of its Ed25519 public key. */
export function nameKeySubject(publicKey: Buffer): string {
  return `n1_${createHash('sha256').update('lunko-name-key-v1').update(publicKey).digest('base64url').slice(0, 32)}`
}

/** The subject of a passkey: a hash of its credential id. */
export function passkeySubject(credentialId: string): string {
  return `p1_${createHash('sha256').update('lunko-passkey-v1').update(credentialId).digest('base64url').slice(0, 32)}`
}

/** What a secret Name Key signs for one action. */
export function reservationMessage(
  action: ReservationAction,
  nonce: string,
  extra: { handle?: string; device?: string } = {},
): string {
  return [
    'LUNKO reservation v1',
    `action: ${action}`,
    ...(extra.handle ? [`handle: ${extra.handle}`] : []),
    ...(extra.device ? [`device: ${extra.device}`] : []),
    `nonce: ${nonce}`,
  ].join('\n')
}

/** What the device key signs to receive a name. */
export const transferMessage = (nonce: string) => `LUNKO name transfer v1\nnonce: ${nonce}`

/** The id under which a single-use value is spent: a hash, never the value. */
export function spentId(kind: string, value: string): string {
  return createHash('sha256').update(`${kind}.${value}`).digest('hex')
}

/** A keyed hash of the client address, different every day, so days cannot be linked. */
export function clientHash(secret: Buffer, ip: string, now: number): string {
  const day = new Date(now).toISOString().slice(0, 10)
  return hmac(secret, `reservation-client-v1.${day}.${ip}`).toString('hex')
}

/** A keyed hash of a Genesis Token mint: one token verifies one reservation, the mint is not kept. */
export function tokenHash(secret: Buffer, mint: string): string {
  return hmac(secret, `genesis-token-v1.${mint}`).toString('hex')
}

/** The first 8 hex characters of SHA-256 of the device key, for the page that shows the QR. */
export function deviceTag(publicKey: Buffer): string {
  return createHash('sha256').update(publicKey).digest('hex').slice(0, 8)
}

const BASE62 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789'
export const CARD_PATTERN = /^[A-Za-z0-9]{8}$/
export const CODE_PATTERN = /^[A-Za-z0-9_-]{22}$/
export const WATCH_PATTERN = /^[A-Za-z0-9_-]{16}$/

export function newCard(): string {
  return Array.from({ length: 8 }, () => BASE62[randomInt(62)]).join('')
}

/** A one-time code (22 characters), its stored hash and the id its watcher polls. */
export function newCode(): { code: string; codeHash: string; watch: string } {
  const code = randomBytes(16).toString('base64url')
  return { code, codeHash: codeHashOf(code), watch: randomBytes(12).toString('base64url') }
}

export function codeHashOf(code: string): string {
  return createHash('sha256').update(`reservation-code-v1.${code}`).digest('hex')
}

/** A session after a key or passkey proof: `<expires>.<subject>.<mac>`, ten minutes, no state. */
export function createSession(secret: Buffer, subject: string, now: number): { token: string; expiresAt: string } {
  const expires = Math.floor((now + SESSION_TTL_MS) / 1000)
  const mac = hmac(secret, `reservation-session-v1.${expires}.${subject}`).toString('base64url')
  return { token: `${expires}.${subject}.${mac}`, expiresAt: new Date(expires * 1000).toISOString() }
}

/** The subject of a valid session. */
export function checkSession(secret: Buffer, token: unknown, now: number): string {
  const match = typeof token === 'string' ? /^(\d{10})\.([np]1_[A-Za-z0-9_-]{32})\.([A-Za-z0-9_-]{43})$/.exec(token) : null
  if (!match) throw new HttpError(400, 'invalid_proof', 'proof: a session token from the status answer')
  const [, expires = '', subject = '', mac = ''] = match
  const expected = hmac(secret, `reservation-session-v1.${expires}.${subject}`)
  const given = Buffer.from(mac, 'base64url')
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) {
    throw new HttpError(401, 'invalid_session', 'the session was not issued by this server')
  }
  if (Number(expires) * 1000 < now) throw new HttpError(401, 'expired_session', 'the session expired; prove the key again')
  return subject
}

/** A passkey challenge bound to one purpose (registration, or one action and device): `<expires>.<random>.<mac>`. */
export function createPasskeyChallenge(secret: Buffer, purpose: string, now: number): { token: string; expiresAt: number } {
  const expires = Math.floor((now + PASSKEY_CHALLENGE_TTL_MS) / 1000)
  const random = randomBytes(16).toString('base64url')
  const mac = hmac(secret, `passkey-challenge-v1.${purpose}.${expires}.${random}`).toString('base64url')
  return { token: `${expires}.${random}.${mac}`, expiresAt: expires * 1000 }
}

/** The expiry (ms) of a passkey challenge this Edge issued for `purpose`, or null. */
export function checkPasskeyChallenge(secret: Buffer, token: string, purpose: string, now: number): number | null {
  const match = /^(\d{10})\.([A-Za-z0-9_-]{22})\.([A-Za-z0-9_-]{43})$/.exec(token)
  if (!match) return null
  const [, expires = '', random = '', mac = ''] = match
  const expected = hmac(secret, `passkey-challenge-v1.${purpose}.${expires}.${random}`)
  const given = Buffer.from(mac, 'base64url')
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null
  const expiresAt = Number(expires) * 1000
  return expiresAt >= now ? expiresAt : null
}

/** The expected wave: 1 for a verified Seeker or three invites, 2 for one invite, 3 for everyone. */
export function waveOf(reservation: Pick<Reservation, 'seekerVerifiedAt' | 'invites'>): 1 | 2 | 3 {
  if (reservation.seekerVerifiedAt || reservation.invites >= 3) return 1
  return reservation.invites >= 1 ? 2 : 3
}

export const isFounder = (memberNo: number) => memberNo <= FOUNDER_LIMIT

// ---------------------------------------------------------------------------------------------
// In memory: for tests and local development, sharing the in-memory name registry.

interface MemoryRow extends Reservation {
  passkey: { id: string; publicKey: Uint8Array; counter: number } | null
  tokenHash: string | null
}

export class MemoryReservationStore implements ReservationStore {
  readonly kind = 'memory'
  private readonly names: MemoryNameStore
  private readonly now: () => number
  private readonly rows = new Map<string, MemoryRow>()
  private readonly spent = new Map<string, number>()
  private readonly clients = new Map<string, number>()
  private readonly codes = new Map<string, CodeRecord & { watch: string }>()
  private nextMember = 1

  constructor(names: MemoryNameStore, now: () => number = Date.now) {
    this.names = names
    this.now = now
  }

  private find(predicate: (row: MemoryRow) => boolean): MemoryRow | undefined {
    for (const row of this.rows.values()) if (predicate(row)) return row
    return undefined
  }

  private static public(row: MemoryRow): Reservation {
    const { passkey: _passkey, tokenHash: _token, ...reservation } = row
    return { ...reservation }
  }

  async spend(id: string, expiresAt: number): Promise<boolean> {
    for (const [key, expiry] of this.spent) if (expiry < this.now()) this.spent.delete(key)
    if (this.spent.has(id)) return false
    this.spent.set(id, expiresAt)
    return true
  }

  async count(clientHash: string, limit: number): Promise<boolean> {
    const next = (this.clients.get(clientHash) ?? 0) + 1
    this.clients.set(clientHash, next)
    return next <= limit
  }

  async create(input: NewReservation): Promise<CreateResult> {
    if (this.find((row) => row.card === input.card)) return { status: 'card_in_use' }
    if (input.passkey && this.find((row) => row.passkey?.id === input.passkey?.id)) return { status: 'passkey_in_use' }
    const claimed = await this.names.claim(input.handle, input.subject)
    if (claimed.status === 'already_yours' || claimed.status === 'key_has_name') return { status: 'key_has_reservation' }
    if (claimed.status !== 'claimed') return { status: claimed.status }
    const row: MemoryRow = {
      handle: input.handle,
      subject: input.subject,
      keyKind: input.keyKind,
      memberNo: this.nextMember++,
      color: input.color,
      card: input.card,
      invites: 0,
      seekerVerifiedAt: null,
      createdAt: new Date(this.now()).toISOString(),
      passkey: input.passkey ? { ...input.passkey } : null,
      tokenHash: null,
    }
    this.rows.set(row.handle, row)
    const referrer = input.referrer ? this.find((other) => other.card === input.referrer && other !== row) : undefined
    if (referrer) referrer.invites += 1
    return { status: 'created', reservation: MemoryReservationStore.public(row) }
  }

  async bySubject(subject: string): Promise<Reservation | null> {
    const row = this.find((candidate) => candidate.subject === subject)
    return row ? MemoryReservationStore.public(row) : null
  }

  async byHandle(handle: string): Promise<Reservation | null> {
    const row = this.rows.get(handle)
    return row ? MemoryReservationStore.public(row) : null
  }

  async byCard(card: string): Promise<Reservation | null> {
    const row = this.find((candidate) => candidate.card === card)
    return row ? MemoryReservationStore.public(row) : null
  }

  async passkey(id: string): Promise<StoredPasskey | null> {
    const row = this.find((candidate) => candidate.passkey?.id === id)
    return row?.passkey ? { ...row.passkey, subject: row.subject } : null
  }

  async setPasskeyCounter(id: string, counter: number): Promise<void> {
    const row = this.find((candidate) => candidate.passkey?.id === id)
    if (row?.passkey) row.passkey.counter = counter
  }

  async delete(subject: string): Promise<boolean> {
    const row = this.find((candidate) => candidate.subject === subject)
    if (!row) return false
    this.rows.delete(row.handle)
    this.names.release(row.handle, subject)
    for (const [hash, code] of this.codes) if (code.handle === row.handle) this.codes.delete(hash)
    return true
  }

  async addCode(input: NewCode): Promise<void> {
    for (const [hash, code] of this.codes) if (code.expiresAt + WATCH_KEEP_MS < this.now()) this.codes.delete(hash)
    this.codes.set(input.codeHash, {
      kind: input.kind,
      handle: input.handle,
      subject: input.subject,
      expiresAt: input.expiresAt,
      usedAt: null,
      deviceTag: null,
      watch: input.watch,
    })
  }

  async code(codeHash: string): Promise<CodeRecord | null> {
    const code = this.codes.get(codeHash)
    return code ? { ...code } : null
  }

  async watch(watch: string): Promise<CodeRecord | null> {
    for (const code of this.codes.values()) {
      if (code.watch === watch && code.expiresAt + WATCH_KEEP_MS >= this.now()) return { ...code }
    }
    return null
  }

  /** Checks a code for the reservation `subject` holds as `handle`, without spending it; as in Postgres. */
  private usable(codeHash: string, kind: CodeKind, handle: string, subject: string): 'ok' | 'code_used' | 'code_expired' {
    const code = this.codes.get(codeHash)
    if (!code) return 'code_expired'
    const fits = code.kind === kind && code.handle === handle && code.subject === subject
    if (fits && code.usedAt === null && code.expiresAt > this.now()) return 'ok'
    return code.usedAt !== null ? 'code_used' : 'code_expired'
  }

  async transfer(input: { subject: string; device: string; deviceTag: string; codeHash: string | null }): Promise<TransferResult> {
    const row = this.find((candidate) => candidate.subject === input.subject)
    if (!row) return { status: 'no_reservation' }
    if (input.codeHash) {
      const state = this.usable(input.codeHash, 'transfer', row.handle, row.subject)
      if (state !== 'ok') return { status: state }
    }
    const moved = this.names.reassign(row.handle, input.subject, input.device)
    if (moved === 'subject_has_name') return { status: 'key_has_name' }
    if (moved !== 'moved') return { status: 'no_reservation' }
    if (input.codeHash) {
      const code = this.codes.get(input.codeHash)
      if (code) Object.assign(code, { usedAt: this.now(), deviceTag: input.deviceTag, handle: null })
    }
    this.rows.delete(row.handle)
    for (const [hash, code] of this.codes) if (code.handle === row.handle) this.codes.delete(hash)
    return { status: 'transferred', reservation: MemoryReservationStore.public(row) }
  }

  async verifySeeker(input: { subject: string; tokenHashes: string[]; codeHash: string | null }): Promise<SeekerResult> {
    const row = this.find((candidate) => candidate.subject === input.subject)
    if (!row) return { status: 'no_reservation' }
    const free = input.tokenHashes.find((hash) => !this.find((other) => other !== row && other.tokenHash === hash))
    if (!free) return { status: 'token_in_use' }
    if (input.codeHash) {
      const state = this.usable(input.codeHash, 'seeker', row.handle, row.subject)
      if (state !== 'ok') return { status: state }
      const code = this.codes.get(input.codeHash)
      if (code) code.usedAt = this.now()
    }
    row.tokenHash = free
    row.seekerVerifiedAt = new Date(this.now()).toISOString()
    return { status: 'verified', verifiedAt: row.seekerVerifiedAt }
  }
}

// ---------------------------------------------------------------------------------------------
// In Postgres: tables `edge.reservations`, `edge.reservation_codes`, `edge.spent_proofs` and
// `edge.reservation_limits` (sql/pending/name-reservations.sql), with `edge.names`.

const UNIQUE_VIOLATION = '23505'

type Row = {
  handle: string
  key_subject: string
  key_kind: KeyKind
  member_no: string | number
  color: Color
  card: string
  invites: number
  seeker_verified_at: Date | null
  created_at: Date
}

const toReservation = (row: Row): Reservation => ({
  handle: row.handle,
  subject: row.key_subject,
  keyKind: row.key_kind,
  memberNo: Number(row.member_no),
  color: row.color,
  card: row.card,
  invites: row.invites,
  seekerVerifiedAt: row.seeker_verified_at ? row.seeker_verified_at.toISOString() : null,
  createdAt: row.created_at.toISOString(),
})

type CodeRow = {
  kind: CodeKind
  handle: string | null
  key_subject: string
  expires_at: Date
  used_at: Date | null
  device_tag: string | null
}

const toCode = (row: CodeRow): CodeRecord => ({
  kind: row.kind,
  handle: row.handle,
  subject: row.key_subject,
  expiresAt: row.expires_at.getTime(),
  usedAt: row.used_at ? row.used_at.getTime() : null,
  deviceTag: row.device_tag,
})

const isUniqueViolation = (error: unknown, constraint?: string) =>
  (error as { code?: string }).code === UNIQUE_VIOLATION &&
  (constraint === undefined || (error as { constraint_name?: string }).constraint_name === constraint)

/** Returned from inside a transaction to roll it back with an answer. */
class Outcome<T> {
  readonly value: T
  constructor(value: T) {
    this.value = value
  }
}

/**
 * Every expiry here was set by Edge's clock, so Edge's clock (`now`) decides it too: a code or a
 * single-use proof lives exactly as long as Edge said, however far the database's clock drifts.
 * The database's own clock only stamps when something happened.
 */
export function createPostgresReservationStore(databaseUrl: string, now: () => number = Date.now): ReservationStore {
  const sql = postgres(databaseUrl, {
    connect_timeout: 10,
    idle_timeout: 20,
    max: 1,
    prepare: false,
    ssl: 'require',
  })
  const columns = sql`handle, key_subject, key_kind, member_no, color, card, invites, seeker_verified_at, created_at`
  const codeColumns = sql`kind, handle, key_subject, expires_at, used_at, device_tag`

  /** Runs `body` in a transaction; an `Outcome` thrown inside rolls back and is returned. */
  async function atomically<T>(body: (tx: postgres.TransactionSql) => Promise<T>): Promise<T> {
    try {
      return (await sql.begin(body)) as T
    } catch (error) {
      if (error instanceof Outcome) return error.value as T
      throw error
    }
  }

  /** Spends a code for the reservation `subject` holds as `handle`: the one the code was issued for. */
  async function spendCode(
    tx: postgres.TransactionSql,
    codeHash: string,
    kind: CodeKind,
    reservation: { handle: string; subject: string },
    set: { deviceTag?: string; detach?: boolean },
  ): Promise<'ok' | 'code_used' | 'code_expired'> {
    const used = await tx`
      update edge.reservation_codes
      set used_at = now(),
          device_tag = ${set.deviceTag ?? null},
          handle = case when ${set.detach ?? false} then null else handle end
      where code_hash = ${codeHash} and kind = ${kind}
        and handle = ${reservation.handle} and key_subject = ${reservation.subject}
        and used_at is null and expires_at > ${new Date(now())}
      returning 1`
    if (used.length > 0) return 'ok'
    const rows = await tx<{ used_at: Date | null }[]>`select used_at from edge.reservation_codes where code_hash = ${codeHash}`
    return rows[0]?.used_at ? 'code_used' : 'code_expired'
  }

  return {
    kind: 'postgres',
    async spend(id, expiresAt) {
      await sql`delete from edge.spent_proofs where expires_at < ${new Date(now())}`
      const rows = await sql`
        insert into edge.spent_proofs (id, expires_at) values (${id}, ${new Date(expiresAt)})
        on conflict do nothing returning id`
      return rows.length > 0
    },
    async count(clientHash, limit) {
      await sql`delete from edge.reservation_limits where day < current_date - ${CLIENT_HASH_DAYS}::int`
      const rows = await sql<{ count: number }[]>`
        insert into edge.reservation_limits (client_hash, day, count) values (${clientHash}, current_date, 1)
        on conflict (client_hash, day) do update set count = edge.reservation_limits.count + 1
        returning count`
      return (rows[0]?.count ?? Number.POSITIVE_INFINITY) <= limit
    },
    async create(input) {
      try {
        return await atomically<CreateResult>(async (tx) => {
          const inserted = await tx`
            insert into edge.names (handle, owner_subject) values (${input.handle}, ${input.subject})
            on conflict do nothing returning handle`
          if (inserted.length === 0) {
            const rows = await tx<{ handle: string; owner_subject: string }[]>`
              select handle, owner_subject from edge.names
              where handle = ${input.handle} or owner_subject = ${input.subject} or skeleton = ${skeleton(input.handle)}`
            if (rows.some((row) => row.owner_subject === input.subject)) return { status: 'key_has_reservation' }
            return rows.some((row) => row.handle === input.handle) ? { status: 'taken' } : { status: 'look_alike' }
          }
          const rows = await tx<Row[]>`
            insert into edge.reservations
              (handle, key_subject, key_kind, color, card, passkey_id, passkey_public_key, passkey_counter)
            values (${input.handle}, ${input.subject}, ${input.keyKind}, ${input.color}, ${input.card},
              ${input.passkey?.id ?? null}, ${input.passkey ? Buffer.from(input.passkey.publicKey) : null},
              ${input.passkey?.counter ?? 0})
            returning ${columns}`
          if (input.referrer) {
            await tx`update edge.reservations set invites = invites + 1
              where card = ${input.referrer} and handle <> ${input.handle}`
          }
          return { status: 'created', reservation: toReservation(rows[0] as Row) }
        })
      } catch (error) {
        if (isUniqueViolation(error, 'reservations_card_key')) return { status: 'card_in_use' }
        if (isUniqueViolation(error, 'reservations_passkey_id_key')) return { status: 'passkey_in_use' }
        throw error
      }
    },
    async bySubject(subject) {
      const rows = await sql<Row[]>`select ${columns} from edge.reservations where key_subject = ${subject}`
      return rows[0] ? toReservation(rows[0]) : null
    },
    async byHandle(handle) {
      const rows = await sql<Row[]>`select ${columns} from edge.reservations where handle = ${handle}`
      return rows[0] ? toReservation(rows[0]) : null
    },
    async byCard(card) {
      const rows = await sql<Row[]>`select ${columns} from edge.reservations where card = ${card}`
      return rows[0] ? toReservation(rows[0]) : null
    },
    async passkey(id) {
      const rows = await sql<{ passkey_public_key: Buffer; passkey_counter: string | number; key_subject: string }[]>`
        select passkey_public_key, passkey_counter, key_subject from edge.reservations where passkey_id = ${id}`
      const row = rows[0]
      return row
        ? { id, publicKey: new Uint8Array(row.passkey_public_key), counter: Number(row.passkey_counter), subject: row.key_subject }
        : null
    },
    async setPasskeyCounter(id, counter) {
      await sql`update edge.reservations set passkey_counter = ${counter} where passkey_id = ${id}`
    },
    async delete(subject) {
      return atomically(async (tx) => {
        const rows = await tx<{ handle: string }[]>`
          delete from edge.reservations where key_subject = ${subject} returning handle`
        const handle = rows[0]?.handle
        if (!handle) return false
        await tx`delete from edge.names where handle = ${handle} and owner_subject = ${subject}`
        await tx`delete from edge.reservation_codes where handle = ${handle}`
        return true
      })
    },
    async addCode(input) {
      await sql`delete from edge.reservation_codes where expires_at < ${new Date(now() - WATCH_KEEP_MS)}`
      await sql`
        insert into edge.reservation_codes (code_hash, watch, kind, handle, key_subject, expires_at)
        values (${input.codeHash}, ${input.watch}, ${input.kind}, ${input.handle}, ${input.subject},
          ${new Date(input.expiresAt)})`
    },
    async code(codeHash) {
      const rows = await sql<CodeRow[]>`select ${codeColumns} from edge.reservation_codes where code_hash = ${codeHash}`
      return rows[0] ? toCode(rows[0]) : null
    },
    async watch(watch) {
      const rows = await sql<CodeRow[]>`
        select ${codeColumns} from edge.reservation_codes
        where watch = ${watch} and expires_at > ${new Date(now() - WATCH_KEEP_MS)}`
      return rows[0] ? toCode(rows[0]) : null
    },
    async transfer(input) {
      try {
        return await atomically<TransferResult>(async (tx) => {
          const rows = await tx<Row[]>`
            select ${columns} from edge.reservations where key_subject = ${input.subject} for update`
          const row = rows[0]
          if (!row) return { status: 'no_reservation' }
          if (input.codeHash) {
            const owner = { handle: row.handle, subject: row.key_subject }
            const state = await spendCode(tx, input.codeHash, 'transfer', owner, { deviceTag: input.deviceTag, detach: true })
            if (state !== 'ok') throw new Outcome<TransferResult>({ status: state })
          }
          const moved = await tx`
            update edge.names set owner_subject = ${input.device}
            where handle = ${row.handle} and owner_subject = ${input.subject} returning handle`
          if (moved.length === 0) throw new Outcome<TransferResult>({ status: 'no_reservation' })
          await tx`delete from edge.reservations where handle = ${row.handle}`
          await tx`delete from edge.reservation_codes where handle = ${row.handle}`
          return { status: 'transferred', reservation: toReservation(row) }
        })
      } catch (error) {
        if (isUniqueViolation(error, 'names_owner_subject_key')) return { status: 'key_has_name' }
        throw error
      }
    },
    async verifySeeker(input) {
      try {
        return await atomically<SeekerResult>(async (tx) => {
          const rows = await tx<{ handle: string }[]>`
            select handle from edge.reservations where key_subject = ${input.subject} for update`
          const handle = rows[0]?.handle
          if (!handle) return { status: 'no_reservation' }
          const held = await tx<{ token_hash: string }[]>`
            select token_hash from edge.reservations
            where token_hash = any(${input.tokenHashes}) and key_subject <> ${input.subject}`
          const free = input.tokenHashes.find((hash) => !held.some((row) => row.token_hash === hash))
          if (!free) return { status: 'token_in_use' }
          if (input.codeHash) {
            const state = await spendCode(tx, input.codeHash, 'seeker', { handle, subject: input.subject }, {})
            if (state !== 'ok') throw new Outcome<SeekerResult>({ status: state })
          }
          const updated = await tx<{ seeker_verified_at: Date }[]>`
            update edge.reservations set token_hash = ${free}, seeker_verified_at = now()
            where key_subject = ${input.subject} returning seeker_verified_at`
          return { status: 'verified', verifiedAt: (updated[0] as { seeker_verified_at: Date }).seeker_verified_at.toISOString() }
        })
      } catch (error) {
        if (isUniqueViolation(error, 'reservations_token_hash_key')) return { status: 'token_in_use' }
        throw error
      }
    },
    async close() {
      await sql.end({ timeout: 5 })
    },
  }
}
