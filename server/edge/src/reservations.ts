// Site reservations of @names. A reservation is bound to a Name Key: a secret Ed25519 key that the
// browser makes and the person saves, or a passkey. Its name lives in the one registry
// (`edge.names`), owned by the Name Key's subject, so the app never hands it to anyone else; moving
// it to the app gives it to the device key and deletes the reservation.
//
// Stored: the name, a hash of the Name Key (or the passkey's credential id and public key), the
// member number, the colour, the card code, the card that invited it, an invite count, when its wave
// opened for it, after a Seeker check its time, and a keyed hash of the network it came from (an IPv4
// /24, an IPv6 /48: an invite from the same network does not count). A verified Genesis Token is kept
// as a keyed hash apart from the reservation: one token gives wave 1 to one reservation, ever, also
// after a move. Never an e-mail, a phone number, a wallet address, an X account or the secret key.
// Codes are stored as hashes, each with the Name Key that asked for it; a client network for the daily
// limits only as a keyed hash per day; a Telegram chat only until its one message is sent. The network
// hashes and the token hashes go 30 days after the last wave opened (PRIVACY). The member number stays
// with the name in the registry once the name moves to the app: it is the founder number of that account.

import { createHash, createHmac, randomBytes, randomInt, timingSafeEqual } from 'node:crypto'
import { isIPv4, isIPv6 } from 'node:net'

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
/**
 * A spent single-use value (a challenge, a proof of work, a passkey challenge, a wallet nonce) is
 * remembered this long after it expires. The check that a value has not expired and its spending are
 * two moments of one request: without the margin, a value checked at the instant it expires could find
 * its own earlier spending already swept away and pass a second time.
 */
export const SPENT_GRACE_MS = 5 * 60_000
/** A reservation not moved to the app lapses 30 days after its wave opened for it (PRIVACY). */
export const RESERVATION_TERM_MS = 30 * 24 * 3_600_000
/** The last wave: once it is open, everyone's is. */
export const LAST_WAVE = 3
/**
 * One sweep opens the waves of reservations in batches of this many, up to OPEN_ROUNDS batches: each
 * batch is one short statement, so a wave of any size never holds the table in one long update.
 */
export const OPEN_BATCH = 1000
export const OPEN_ROUNDS = 20
/** The Telegram start link lives 30 minutes: time to install Telegram and press Start. */
export const TELEGRAM_CODE_TTL_MS = 30 * 60_000

export type KeyKind = 'key' | 'passkey'
export type CodeKind = 'transfer' | 'seeker' | 'telegram'
export type Locale = 'uk' | 'en'
export type ReservationAction =
  | 'reserve'
  | 'status'
  | 'delete'
  | 'transfer_code'
  | 'seeker_code'
  | 'seeker'
  | 'transfer'
  | 'transfer_confirm'
  | 'telegram'
  | 'backup_key'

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
  /** When Edge first saw this reservation's wave open; it lapses RESERVATION_TERM_MS later. */
  waveOpenedAt: string | null
  /** Whether a Telegram chat waits for the one message about the wave. */
  telegram: boolean
  /** A passkey reservation that also answers to a backup Name Key (a secret key). */
  backupKey: boolean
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
  /**
   * A keyed hash of the network the reservation came from (`networkHash`): an invite counts only when
   * it differs from the referrer's. Null when unknown; then the invite counts.
   */
  network: string | null
  passkey: { id: string; publicKey: Uint8Array; counter: number } | null
}

/** A daily limit: a keyed hash of a network (or of the day itself) and how many reservations it may count. */
export interface LimitBucket {
  hash: string
  limit: number
}

/** No refusal at any count: the bucket only makes the proof of work harder. */
export const NO_LIMIT = Number.MAX_SAFE_INTEGER

/**
 * A daily counter of a client: its limit (`NO_LIMIT` when it never refuses), and from which count the
 * proof of work doubles, again every `rampStep` more, up to ×16 (`rampFrom` null: never).
 */
export interface ClientBucket extends LimitBucket {
  bucket: NetworkBucket | 'day'
  rampFrom: number | null
  rampStep: number
}

/** Setting or removing the backup Name Key of a passkey reservation. */
export type BackupResult = 'set' | 'removed' | 'key_has_reservation' | 'no_reservation'

export type CreateResult =
  | { status: 'created'; reservation: Reservation }
  | { status: 'taken' | 'look_alike' | 'key_has_reservation' | 'card_in_use' | 'passkey_in_use' }

export interface CodeRecord {
  kind: CodeKind
  /** The reserved name; null once the code moved it. */
  handle: string | null
  /** The Name Key that asked for the code: it works only while this key holds the name. */
  subject: string
  /** Until when the code works; a scanned transfer code, until when the page may confirm the move. */
  expiresAt: number
  usedAt: number | null
  /** A transfer code: the device key (`k1_…`) that scanned it and waits for the page's confirmation. */
  deviceSubject: string | null
  deviceTag: string | null
  declinedAt: number | null
  /** A Telegram code: the language of the one message. */
  locale: Locale | null
}

export interface NewCode {
  codeHash: string
  watch: string
  kind: CodeKind
  handle: string
  /** The Name Key that asks for the code. */
  subject: string
  expiresAt: number
  locale?: Locale | null
}

export type TransferResult =
  { status: 'transferred'; reservation: Reservation } | { status: 'no_reservation' | 'key_has_name' }

export type ScanResult = { status: 'waiting'; expiresAt: number } | { status: 'code_used' | 'code_expired' }

export type ConfirmResult =
  | { status: 'transferred'; reservation: Reservation; deviceTag: string }
  | { status: 'declined'; deviceTag: string }
  | { status: 'no_code' | 'not_scanned' | 'code_used' | 'code_expired' | 'key_has_name' | 'no_reservation' }

export interface TelegramWait {
  subject: string
  chatId: number
  locale: Locale
}

export type TelegramStartResult = 'connected' | 'code_used' | 'code_expired'

export interface SweepCounts {
  opened: number
  lapsed: number
  purged: number
}

export type SeekerResult =
  | { status: 'verified'; verifiedAt: string }
  | { status: 'no_reservation' | 'token_in_use' | 'code_used' | 'code_expired' }

export interface ReservationStore {
  readonly kind: 'memory' | 'postgres'
  /** Spends a single-use id (a hash of a challenge or a proof of work); false when spent before. */
  spend(id: string, expiresAt: number): Promise<boolean>
  /**
   * Counts one reservation in every bucket on `day` (Edge's UTC day), all of them or none: the index
   * of the first bucket already at its limit, or null once every bucket counted it.
   */
  admit(buckets: readonly LimitBucket[], day: string): Promise<number | null>
  /** Takes back one count from each bucket, for a reservation `admit` let through that was not made. */
  release(hashes: readonly string[], day: string): Promise<void>
  /** What `hash` counted on `day`. */
  counted(hash: string, day: string): Promise<number>
  /**
   * Atomic with the registry: the name, a look-alike or the key already taken refuse it, and so does a
   * key that is another reservation's backup Name Key.
   */
  create(input: NewReservation): Promise<CreateResult>
  bySubject(subject: string): Promise<Reservation | null>
  /** The passkey reservation that `subject`, a secret key, is the backup Name Key of: its passkey's subject. */
  primaryOf(subject: string): Promise<string | null>
  /**
   * Sets (or, with `backup` null, removes) the backup Name Key of the passkey reservation `subject`
   * holds. A key that holds a name, or backs up another reservation, is refused.
   */
  setBackup(input: { subject: string; backup: string | null }): Promise<BackupResult>
  byHandle(handle: string): Promise<Reservation | null>
  byCard(card: string): Promise<Reservation | null>
  passkey(id: string): Promise<StoredPasskey | null>
  setPasskeyCounter(id: string, counter: number): Promise<void>
  /** Deletes the reservation, frees its name, drops its codes and Telegram chat, and takes back its invite. */
  delete(subject: string): Promise<boolean>
  /** A code for the reservation `subject` holds as `handle`; spent only while that is still so. */
  addCode(input: NewCode): Promise<void>
  code(codeHash: string): Promise<CodeRecord | null>
  /** A code by its watch id, while its watcher may still ask. */
  watch(watch: string): Promise<CodeRecord | null>
  /** Gives the name to the device key and deletes the reservation: a move with the Name Key itself. */
  transfer(input: { subject: string; device: string }): Promise<TransferResult>
  /** A device scanned a transfer code of the reservation `subject` holds as `handle`: it waits for the page. */
  scan(input: {
    codeHash: string
    subject: string
    handle: string
    device: string
    deviceTag: string
  }): Promise<ScanResult>
  /** The page with the Name Key accepts or declines the device that scanned its code. */
  confirm(input: { subject: string; handle: string; watch: string; accept: boolean }): Promise<ConfirmResult>
  /**
   * Records a Seeker check. A reservation that holds a token keeps it; otherwise it spends the first
   * token hash never spent before, by any reservation, gone or moved ones included.
   */
  verifySeeker(input: { subject: string; tokenHashes: string[]; codeHash: string | null }): Promise<SeekerResult>
  /**
   * Notes when each wave first opened and when each reservation's wave opened for it (up to
   * `openWave`, at most OPEN_BATCH × OPEN_ROUNDS reservations a run), deletes up to `limit`
   * reservations whose wave opened more than `termMs` ago, as `delete` does, and `termMs` after the
   * last wave opened forgets the Genesis Token hashes and the network hashes (`purged`, how many).
   */
  sweep(input: { openWave: number; termMs: number; limit: number }): Promise<SweepCounts>
  /** `/start <code>` in the bot: spends the Telegram code and keeps the chat for one message. */
  telegramStart(input: { codeHash: string; chatId: number; consent: string }): Promise<TelegramStartResult>
  /** `/stop` in the bot: forgets the chat for every reservation; how many it waited for. */
  telegramStop(chatId: number): Promise<number>
  /** The page turns the message off. */
  telegramUnlink(subject: string): Promise<boolean>
  /**
   * Claims up to `limit` chats whose wave is open, so that no other run sends to them; first forgets
   * chats claimed more than `staleMs` ago and never marked sent (at most one message, never two).
   */
  telegramDue(input: {
    openWave: number
    limit: number
    staleMs: number
  }): Promise<{ due: TelegramWait[]; dropped: number }>
  /** The message went out (or can never go): the chat is forgotten. */
  telegramSent(subject: string): Promise<void>
  /** The message did not go out: try again later, or forget the chat after `maxAttempts`. */
  telegramRetry(subject: string, maxAttempts: number): Promise<'kept' | 'dropped'>
  /** A claimed chat that was not tried in this run goes back to the queue, its attempts unchanged. */
  telegramRelease(subject: string): Promise<void>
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
/** What a proof is for, beyond its action: the name it reserves, the device a name moves to. */
export interface ProofBinding {
  handle?: string
  device?: string
}

export function reservationMessage(action: ReservationAction, nonce: string, extra: ProofBinding = {}): string {
  return [
    'LUNKO reservation v1',
    `action: ${action}`,
    ...(extra.handle ? [`handle: ${extra.handle}`] : []),
    ...(extra.device ? [`device: ${extra.device}`] : []),
    `nonce: ${nonce}`,
  ].join('\n')
}

/** The same binding in a passkey challenge's purpose: the device a name moves to, or null. */
export function proofBinding(extra: ProofBinding): string | null {
  return extra.device ?? null
}

/** What the device key signs to receive a name. */
export const transferMessage = (nonce: string) => `LUNKO name transfer v1\nnonce: ${nonce}`

/** The id under which a single-use value is spent: a hash, never the value. */
export function spentId(kind: string, value: string): string {
  return createHash('sha256').update(`${kind}.${value}`).digest('hex')
}

/** Edge's UTC day, the unit of the daily limits. */
export const dayOf = (now: number) => new Date(now).toISOString().slice(0, 10)

/**
 * The daily counters of a client: an IPv4 address and its /24; an IPv6 /64 (one home or phone), /56
 * and /48; anything else as it is (`other`).
 */
export type NetworkBucket = 'v4' | 'v4_24' | 'v6_64' | 'v6_56' | 'v6_48' | 'other'

/** The first four 16-bit groups of an IPv6 address (enough for a /64 and anything wider). */
function ipv6Head(address: string): number[] {
  const [left = '', right = ''] = address.includes('::') ? address.split('::') : [address, '']
  const head = left ? left.split(':') : []
  const tail = right ? right.split(':') : []
  // An embedded IPv4 tail takes two groups.
  const tailGroups = tail.reduce((count, group) => count + (group.includes('.') ? 2 : 1), 0)
  const groups = [...head, ...Array<string>(Math.max(0, 8 - head.length - tailGroups)).fill('0'), ...tail]
  return groups.slice(0, 4).map((group) => (group.includes('.') ? 0 : Number.parseInt(group, 16)))
}

/**
 * The networks a client address belongs to, narrowest first: the address itself (an IPv4 address; an
 * IPv6 address by its /64, since one home or phone gets a whole /64), then an IPv4 /24, or an IPv6 /56
 * and /48. Vercel passes no autonomous-system number, so a whole provider cannot be counted as one.
 */
export function clientNetworks(ip: string): { bucket: NetworkBucket; network: string }[] {
  const address = ip.trim().toLowerCase().replace(/%.*$/, '')
  const mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/.exec(address)
  const v4 = mapped ? (mapped[1] as string) : isIPv4(address) ? address : null
  if (v4) {
    return [
      { bucket: 'v4', network: v4 },
      { bucket: 'v4_24', network: `${v4.split('.').slice(0, 3).join('.')}.0/24` },
    ]
  }
  if (!isIPv6(address)) return [{ bucket: 'other', network: address }]
  const [a = 0, b = 0, c = 0, d = 0] = ipv6Head(address)
  const hex = (groups: number[]) => groups.map((group) => group.toString(16)).join(':')
  return [
    { bucket: 'v6_64', network: `${hex([a, b, c, d])}::/64` },
    { bucket: 'v6_56', network: `${hex([a, b, c, d & 0xff00])}::/56` },
    { bucket: 'v6_48', network: `${hex([a, b, c])}::/48` },
  ]
}

/** The network a client address counts as for the per-address limit: an IPv4 address, an IPv6 /64. */
export function clientNetwork(ip: string): string {
  return (clientNetworks(ip)[0] as { network: string }).network
}

/** A keyed hash of one of the client's networks, different every day, so days cannot be linked. */
export function networkDayHash(secret: Buffer, network: string, now: number): string {
  return hmac(secret, `reservation-client-v1.${dayOf(now)}.${network}`).toString('hex')
}

/** The per-address bucket of the daily limit. */
export function clientHash(secret: Buffer, ip: string, now: number): string {
  return networkDayHash(secret, clientNetwork(ip), now)
}

/**
 * The daily counters of a client address, narrowest first. Only an IPv6 /64 (one home) is refused at
 * `address`; an IPv4 address, often a whole carrier or relay, pays more work from `address` and is
 * refused only at `v4Cap`; the wider networks only make the work harder.
 */
export function clientBuckets(
  secret: Buffer,
  ip: string,
  now: number,
  limits: Record<'address' | 'v4Cap' | 'v4Net24' | 'v6Net56' | 'v6Net48', number>,
): ClientBucket[] {
  const rules: Record<NetworkBucket, { limit: number; rampFrom: number | null }> = {
    v4: { limit: limits.v4Cap, rampFrom: limits.address },
    v4_24: { limit: NO_LIMIT, rampFrom: limits.v4Net24 },
    v6_64: { limit: limits.address, rampFrom: null },
    v6_56: { limit: NO_LIMIT, rampFrom: limits.v6Net56 },
    v6_48: { limit: NO_LIMIT, rampFrom: limits.v6Net48 },
    other: { limit: limits.address, rampFrom: null },
  }
  return clientNetworks(ip).map(({ bucket, network }) => {
    const rule = rules[bucket]
    return { bucket, hash: networkDayHash(secret, network, now), ...rule, rampStep: rule.rampFrom ?? 1 }
  })
}

/**
 * The key under which all reservations of a day are counted. Nothing refuses at any total: the proof
 * of work grows with it instead (`powCounterMax`).
 */
export function dayTotalHash(secret: Buffer, now: number): string {
  return hmac(secret, `reservation-day-total-v1.${dayOf(now)}`).toString('hex')
}

/**
 * A keyed hash of the wider network a reservation came from, the same every day: an IPv4 /24, an IPv6
 * /48. An invite from the network of the card that sent it does not count.
 */
export function networkHash(secret: Buffer, ip: string): string {
  const networks = clientNetworks(ip)
  const wide = networks.find((entry) => entry.bucket === 'v4_24' || entry.bucket === 'v6_48') ?? networks[0]
  return hmac(secret, `reservation-network-v1.${(wide as { network: string }).network}`).toString('hex')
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
  const match =
    typeof token === 'string' ? /^(\d{10})\.([np]1_[A-Za-z0-9_-]{32})\.([A-Za-z0-9_-]{43})$/.exec(token) : null
  if (!match) throw new HttpError(400, 'invalid_proof', 'proof: a session token from the status answer')
  const [, expires = '', subject = '', mac = ''] = match
  const expected = hmac(secret, `reservation-session-v1.${expires}.${subject}`)
  const given = Buffer.from(mac, 'base64url')
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) {
    throw new HttpError(401, 'invalid_session', 'the session was not issued by this server')
  }
  if (Number(expires) * 1000 < now)
    throw new HttpError(401, 'expired_session', 'the session expired; prove the key again')
  return subject
}

/** A passkey challenge bound to one purpose (registration, or one action and device): `<expires>.<random>.<mac>`. */
export function createPasskeyChallenge(
  secret: Buffer,
  purpose: string,
  now: number,
): { token: string; expiresAt: number } {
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

/** When a reservation lapses if it is not moved: 30 days after its wave opened for it, or null. */
export function moveBy(reservation: Pick<Reservation, 'waveOpenedAt'>): string | null {
  if (!reservation.waveOpenedAt) return null
  return new Date(Date.parse(reservation.waveOpenedAt) + RESERVATION_TERM_MS).toISOString()
}

/** The expected wave: 1 for a verified Seeker or three invites, 2 for one invite, 3 for everyone. */
export function waveOf(reservation: Pick<Reservation, 'seekerVerifiedAt' | 'invites'>): 1 | 2 | 3 {
  if (reservation.seekerVerifiedAt || reservation.invites >= 3) return 1
  return reservation.invites >= 1 ? 2 : 3
}

export const isFounder = (memberNo: number) => memberNo <= FOUNDER_LIMIT

// ---------------------------------------------------------------------------------------------
// In memory: for tests and local development, sharing the in-memory name registry.

interface MemoryRow extends Omit<Reservation, 'telegram' | 'backupKey'> {
  passkey: { id: string; publicKey: Uint8Array; counter: number } | null
  backup: string | null
  network: string | null
  referrer: string | null
}

interface MemoryWait extends TelegramWait {
  consent: string
  consentedAt: number
  claimedAt: number | null
  attempts: number
}

type MemoryCode = CodeRecord & { watch: string }

export class MemoryReservationStore implements ReservationStore {
  readonly kind = 'memory'
  private readonly names: MemoryNameStore
  private readonly now: () => number
  private readonly rows = new Map<string, MemoryRow>()
  private readonly spent = new Map<string, number>()
  private readonly clients = new Map<string, number>()
  private readonly codes = new Map<string, MemoryCode>()
  private readonly waits = new Map<string, MemoryWait>()
  /** Spent Genesis Tokens by hash: the reservation each gave wave 1 to, null once it left. */
  private readonly tokens = new Map<string, { subject: string | null }>()
  /** When each wave first opened. */
  private readonly waves = new Map<number, number>()
  private nextMember = 1

  constructor(names: MemoryNameStore, now: () => number = Date.now) {
    this.names = names
    this.now = now
  }

  private find(predicate: (row: MemoryRow) => boolean): MemoryRow | undefined {
    for (const row of this.rows.values()) if (predicate(row)) return row
    return undefined
  }

  private public(row: MemoryRow): Reservation {
    const { passkey: _passkey, network: _network, referrer: _referrer, backup, ...reservation } = row
    return { ...reservation, telegram: this.waits.has(row.subject), backupKey: backup !== null }
  }

  async spend(id: string, expiresAt: number): Promise<boolean> {
    for (const [key, expiry] of this.spent) if (expiry + SPENT_GRACE_MS < this.now()) this.spent.delete(key)
    if (this.spent.has(id)) return false
    this.spent.set(id, expiresAt)
    return true
  }

  async admit(buckets: readonly LimitBucket[], day: string): Promise<number | null> {
    const oldest = dayOf(this.now() - CLIENT_HASH_DAYS * 86_400_000)
    for (const key of this.clients.keys()) if (key.slice(0, 10) < oldest) this.clients.delete(key)
    const over = buckets.findIndex((bucket) => (this.clients.get(`${day}.${bucket.hash}`) ?? 0) + 1 > bucket.limit)
    if (over >= 0) return over
    for (const bucket of buckets)
      this.clients.set(`${day}.${bucket.hash}`, (this.clients.get(`${day}.${bucket.hash}`) ?? 0) + 1)
    return null
  }

  async release(hashes: readonly string[], day: string): Promise<void> {
    for (const hash of hashes) {
      const count = this.clients.get(`${day}.${hash}`) ?? 0
      if (count > 0) this.clients.set(`${day}.${hash}`, count - 1)
    }
  }

  async counted(hash: string, day: string): Promise<number> {
    return this.clients.get(`${day}.${hash}`) ?? 0
  }

  async create(input: NewReservation): Promise<CreateResult> {
    if (this.find((row) => row.card === input.card)) return { status: 'card_in_use' }
    if (input.passkey && this.find((row) => row.passkey?.id === input.passkey?.id)) return { status: 'passkey_in_use' }
    if (this.find((row) => row.backup === input.subject)) return { status: 'key_has_reservation' }
    const claimed = await this.names.claim(input.handle, input.subject)
    if (claimed.status === 'already_yours' || claimed.status === 'key_has_name')
      return { status: 'key_has_reservation' }
    if (claimed.status !== 'claimed') return { status: claimed.status }
    const card = input.referrer ? this.find((other) => other.card === input.referrer) : undefined
    // An invite from the referrer's own network does not count.
    const referrer = card && !(card.network !== null && card.network === input.network) ? card : undefined
    const row: MemoryRow = {
      handle: input.handle,
      subject: input.subject,
      keyKind: input.keyKind,
      memberNo: this.nextMember++,
      color: input.color,
      card: input.card,
      invites: 0,
      seekerVerifiedAt: null,
      waveOpenedAt: null,
      createdAt: new Date(this.now()).toISOString(),
      passkey: input.passkey ? { ...input.passkey } : null,
      backup: null,
      network: input.network,
      referrer: referrer ? referrer.card : null,
    }
    this.rows.set(row.handle, row)
    if (referrer) referrer.invites += 1
    return { status: 'created', reservation: this.public(row) }
  }

  async bySubject(subject: string): Promise<Reservation | null> {
    const row = this.find((candidate) => candidate.subject === subject)
    return row ? this.public(row) : null
  }

  async byHandle(handle: string): Promise<Reservation | null> {
    const row = this.rows.get(handle)
    return row ? this.public(row) : null
  }

  async primaryOf(subject: string): Promise<string | null> {
    return this.find((row) => row.backup === subject)?.subject ?? null
  }

  async setBackup(input: { subject: string; backup: string | null }): Promise<BackupResult> {
    const row = this.find((candidate) => candidate.subject === input.subject)
    if (!row || row.keyKind !== 'passkey') return 'no_reservation'
    if (input.backup !== null) {
      const backup = input.backup
      if ((await this.names.nameOf(backup)) !== null) return 'key_has_reservation'
      if (this.find((other) => other !== row && other.backup === backup)) return 'key_has_reservation'
    }
    row.backup = input.backup
    return input.backup === null ? 'removed' : 'set'
  }

  async byCard(card: string): Promise<Reservation | null> {
    const row = this.find((candidate) => candidate.card === card)
    return row ? this.public(row) : null
  }

  async passkey(id: string): Promise<StoredPasskey | null> {
    const row = this.find((candidate) => candidate.passkey?.id === id)
    return row?.passkey ? { ...row.passkey, subject: row.subject } : null
  }

  async setPasskeyCounter(id: string, counter: number): Promise<void> {
    const row = this.find((candidate) => candidate.passkey?.id === id)
    if (row?.passkey) row.passkey.counter = counter
  }

  /** A reservation that leaves keeps its Genesis Token spent: no other reservation gets wave 1 from it. */
  private detachToken(subject: string): void {
    for (const token of this.tokens.values()) if (token.subject === subject) token.subject = null
  }

  /** Drops a reservation that leaves without moving: its name, codes, chat and the invite it counted. */
  private drop(row: MemoryRow): void {
    this.rows.delete(row.handle)
    this.detachToken(row.subject)
    this.names.release(row.handle, row.subject)
    for (const [hash, code] of this.codes) if (code.handle === row.handle) this.codes.delete(hash)
    this.waits.delete(row.subject)
    const referrer = row.referrer ? this.find((other) => other.card === row.referrer) : undefined
    if (referrer && referrer.invites > 0) referrer.invites -= 1
  }

  async delete(subject: string): Promise<boolean> {
    const row = this.find((candidate) => candidate.subject === subject)
    if (!row) return false
    this.drop(row)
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
      deviceSubject: null,
      deviceTag: null,
      declinedAt: null,
      locale: input.locale ?? null,
      watch: input.watch,
    })
  }

  async code(codeHash: string): Promise<CodeRecord | null> {
    const code = this.codes.get(codeHash)
    if (!code) return null
    const { watch: _watch, ...record } = code
    return record
  }

  async watch(watch: string): Promise<CodeRecord | null> {
    for (const code of this.codes.values()) {
      if (code.watch === watch && code.expiresAt + WATCH_KEEP_MS >= this.now()) {
        const { watch: _watch, ...record } = code
        return record
      }
    }
    return null
  }

  /** A fresh code of `kind` for the reservation `subject` holds as `handle`; as in Postgres. */
  private usable(
    codeHash: string,
    kind: CodeKind,
    handle: string,
    subject: string,
  ): 'ok' | 'code_used' | 'code_expired' {
    const code = this.codes.get(codeHash)
    if (!code) return 'code_expired'
    const fits = code.kind === kind && code.handle === handle && code.subject === subject
    if (
      fits &&
      code.usedAt === null &&
      code.declinedAt === null &&
      code.deviceSubject === null &&
      code.expiresAt > this.now()
    ) {
      return 'ok'
    }
    return code.usedAt !== null || code.deviceSubject !== null ? 'code_used' : 'code_expired'
  }

  /** Gives the name of `row` to `device` and closes the reservation; false when the device has a name. */
  private move(row: MemoryRow, device: string): 'moved' | 'key_has_name' | 'no_reservation' {
    const moved = this.names.reassign(row.handle, row.subject, device, row.memberNo)
    if (moved === 'subject_has_name') return 'key_has_name'
    if (moved !== 'moved') return 'no_reservation'
    this.rows.delete(row.handle)
    this.detachToken(row.subject)
    for (const [hash, code] of this.codes) if (code.handle === row.handle) this.codes.delete(hash)
    this.waits.delete(row.subject)
    return 'moved'
  }

  async transfer(input: { subject: string; device: string }): Promise<TransferResult> {
    const row = this.find((candidate) => candidate.subject === input.subject)
    if (!row) return { status: 'no_reservation' }
    const reservation = this.public(row)
    const moved = this.move(row, input.device)
    return moved === 'moved' ? { status: 'transferred', reservation } : { status: moved }
  }

  async scan(input: {
    codeHash: string
    subject: string
    handle: string
    device: string
    deviceTag: string
  }): Promise<ScanResult> {
    const state = this.usable(input.codeHash, 'transfer', input.handle, input.subject)
    if (state !== 'ok') return { status: state }
    // Only while the Name Key that asked for the code still holds the name.
    if (this.rows.get(input.handle)?.subject !== input.subject) return { status: 'code_expired' }
    const code = this.codes.get(input.codeHash) as MemoryCode
    const expiresAt = this.now() + CODE_TTL_MS
    Object.assign(code, { deviceSubject: input.device, deviceTag: input.deviceTag, expiresAt })
    return { status: 'waiting', expiresAt }
  }

  async confirm(input: { subject: string; handle: string; watch: string; accept: boolean }): Promise<ConfirmResult> {
    const code = [...this.codes.values()].find(
      (candidate) =>
        candidate.watch === input.watch &&
        candidate.kind === 'transfer' &&
        candidate.subject === input.subject &&
        candidate.handle === input.handle,
    )
    if (!code) return { status: 'no_code' }
    if (code.usedAt !== null || code.declinedAt !== null) return { status: 'code_used' }
    if (code.deviceSubject === null || code.deviceTag === null) return { status: 'not_scanned' }
    if (code.expiresAt <= this.now()) return { status: 'code_expired' }
    const deviceTag = code.deviceTag
    if (!input.accept) {
      code.declinedAt = this.now()
      return { status: 'declined', deviceTag }
    }
    const row = this.find((candidate) => candidate.subject === input.subject)
    if (!row || row.handle !== input.handle) return { status: 'no_reservation' }
    const reservation = this.public(row)
    // The code outlives the reservation for its watcher: detached from the name, marked used.
    code.handle = null
    const moved = this.move(row, code.deviceSubject)
    if (moved !== 'moved') {
      code.handle = input.handle
      return { status: moved }
    }
    code.usedAt = this.now()
    return { status: 'transferred', reservation, deviceTag }
  }

  async verifySeeker(input: {
    subject: string
    tokenHashes: string[]
    codeHash: string | null
  }): Promise<SeekerResult> {
    const row = this.find((candidate) => candidate.subject === input.subject)
    if (!row) return { status: 'no_reservation' }
    const own = [...this.tokens].find(([, token]) => token.subject === row.subject)?.[0]
    const free = own ?? input.tokenHashes.find((hash) => !this.tokens.has(hash))
    if (!free) return { status: 'token_in_use' }
    if (input.codeHash) {
      const state = this.usable(input.codeHash, 'seeker', row.handle, row.subject)
      if (state !== 'ok') return { status: state }
      const code = this.codes.get(input.codeHash)
      if (code) code.usedAt = this.now()
    }
    if (!own) {
      this.tokens.set(free, { subject: row.subject })
      row.seekerVerifiedAt = new Date(this.now()).toISOString()
    }
    return { status: 'verified', verifiedAt: row.seekerVerifiedAt ?? new Date(this.now()).toISOString() }
  }

  async sweep(input: { openWave: number; termMs: number; limit: number }): Promise<SweepCounts> {
    for (let wave = 1; wave <= input.openWave; wave += 1) if (!this.waves.has(wave)) this.waves.set(wave, this.now())
    let opened = 0
    for (const row of this.rows.values()) {
      if (opened >= OPEN_BATCH * OPEN_ROUNDS) break
      if (row.waveOpenedAt === null && input.openWave > 0 && waveOf(row) <= input.openWave) {
        row.waveOpenedAt = new Date(this.now()).toISOString()
        opened += 1
      }
    }
    const lapsed = [...this.rows.values()]
      .filter((row) => row.waveOpenedAt !== null && Date.parse(row.waveOpenedAt) + input.termMs < this.now())
      .slice(0, input.limit)
    for (const row of lapsed) this.drop(row)
    let purged = 0
    const last = this.waves.get(LAST_WAVE)
    if (last !== undefined && last + input.termMs < this.now()) {
      purged += this.tokens.size
      this.tokens.clear()
      for (const row of this.rows.values()) {
        if (row.network !== null) {
          row.network = null
          purged += 1
        }
      }
    }
    return { opened, lapsed: lapsed.length, purged }
  }

  async telegramStart(input: { codeHash: string; chatId: number; consent: string }): Promise<TelegramStartResult> {
    const code = this.codes.get(input.codeHash)
    if (!code || code.kind !== 'telegram') return 'code_expired'
    if (code.usedAt !== null) return 'code_used'
    if (code.expiresAt <= this.now()) return 'code_expired'
    const row = code.handle ? this.rows.get(code.handle) : undefined
    if (!row || row.subject !== code.subject) return 'code_expired'
    code.usedAt = this.now()
    // A send in flight keeps its claim and its attempts: a new link does not start a second one.
    const held = this.waits.get(row.subject)
    const claimed = held !== undefined && held.claimedAt !== null
    this.waits.set(row.subject, {
      subject: row.subject,
      chatId: input.chatId,
      locale: code.locale ?? 'en',
      consent: input.consent,
      consentedAt: this.now(),
      claimedAt: claimed ? held.claimedAt : null,
      attempts: claimed ? held.attempts : 0,
    })
    return 'connected'
  }

  async telegramStop(chatId: number): Promise<number> {
    let removed = 0
    for (const [subject, wait] of this.waits) {
      if (wait.chatId === chatId) {
        this.waits.delete(subject)
        removed += 1
      }
    }
    return removed
  }

  async telegramUnlink(subject: string): Promise<boolean> {
    return this.waits.delete(subject)
  }

  async telegramDue(input: {
    openWave: number
    limit: number
    staleMs: number
  }): Promise<{ due: TelegramWait[]; dropped: number }> {
    let dropped = 0
    for (const [subject, wait] of this.waits) {
      if (wait.claimedAt !== null && wait.claimedAt + input.staleMs < this.now()) {
        this.waits.delete(subject)
        dropped += 1
      }
    }
    const due: TelegramWait[] = []
    const waiting = [...this.waits.values()].sort((a, b) => a.consentedAt - b.consentedAt)
    for (const wait of waiting) {
      if (due.length >= input.limit) break
      const row = this.find((candidate) => candidate.subject === wait.subject)
      if (wait.claimedAt !== null || !row || input.openWave === 0) continue
      // A wave once opened stays open, even if the invites that opened it went away.
      if (row.waveOpenedAt === null && waveOf(row) > input.openWave) continue
      wait.claimedAt = this.now()
      due.push({ subject: wait.subject, chatId: wait.chatId, locale: wait.locale })
    }
    return { due, dropped }
  }

  async telegramSent(subject: string): Promise<void> {
    this.waits.delete(subject)
  }

  async telegramRetry(subject: string, maxAttempts: number): Promise<'kept' | 'dropped'> {
    const wait = this.waits.get(subject)
    if (!wait) return 'dropped'
    wait.attempts += 1
    wait.claimedAt = null
    if (wait.attempts < maxAttempts) return 'kept'
    this.waits.delete(subject)
    return 'dropped'
  }

  async telegramRelease(subject: string): Promise<void> {
    const wait = this.waits.get(subject)
    if (wait) wait.claimedAt = null
  }

  /** Every reservation on the site, as `bySubject` gives it; for the operator panel in memory. */
  entries(): Reservation[] {
    return [...this.rows.values()].map((row) => this.public(row))
  }

  /** When each wave first opened (ms since epoch), by wave; for the operator panel in memory. */
  waveTimes(): { wave: number; openedAt: number }[] {
    return [...this.waves].sort(([a], [b]) => a - b).map(([wave, openedAt]) => ({ wave, openedAt }))
  }
}

// ---------------------------------------------------------------------------------------------
// In Postgres: tables `edge.reservations`, `edge.reservation_codes`, `edge.spent_proofs`,
// `edge.reservation_limits`, `edge.telegram_waits`, `edge.genesis_tokens` and `edge.waves`
// (sql/2026-12-08-name-reservations.sql), with `edge.names`.
//
// Locks, always in this order, so two requests never wait on each other: a reservation row, then
// the registry row of its name, then its codes.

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
  wave_opened_at: Date | null
  telegram: boolean
  backup_key: boolean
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
  waveOpenedAt: row.wave_opened_at ? row.wave_opened_at.toISOString() : null,
  telegram: row.telegram,
  backupKey: row.backup_key,
  createdAt: row.created_at.toISOString(),
})

type CodeRow = {
  kind: CodeKind
  handle: string | null
  key_subject: string
  expires_at: Date
  used_at: Date | null
  device_subject: string | null
  device_tag: string | null
  declined_at: Date | null
  locale: Locale | null
}

const toCode = (row: CodeRow): CodeRecord => ({
  kind: row.kind,
  handle: row.handle,
  subject: row.key_subject,
  expiresAt: row.expires_at.getTime(),
  usedAt: row.used_at ? row.used_at.getTime() : null,
  deviceSubject: row.device_subject,
  deviceTag: row.device_tag,
  declinedAt: row.declined_at ? row.declined_at.getTime() : null,
  locale: row.locale,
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
  const at = () => new Date(now())
  const telegramOf = sql`exists (select 1 from edge.telegram_waits w where w.key_subject = r.key_subject) as telegram`
  const columns = sql`r.handle, r.key_subject, r.key_kind, r.member_no, r.color, r.card, r.invites, r.seeker_verified_at,
    r.wave_opened_at, ${telegramOf}, r.backup_subject is not null as backup_key, r.created_at`
  const codeColumns = sql`kind, handle, key_subject, expires_at, used_at, device_subject, device_tag, declined_at, locale`
  /** The wave of a reservation row `r`, as `waveOf` reckons it. */
  const waveSql = sql`(case when r.seeker_verified_at is not null or r.invites >= 3 then 1 when r.invites >= 1 then 2 else 3 end)`

  /**
   * Serialises everything that makes `subject` a Name Key, until the transaction ends: a reservation
   * with it, and a backup key set to it. So one key is never both, nor the backup of two reservations.
   */
  const lockNameKey = (tx: postgres.TransactionSql, subject: string) =>
    tx`select pg_advisory_xact_lock(hashtextextended(${`lunko-name-key.${subject}`}, 0))`

  /** Runs `body` in a transaction; an `Outcome` thrown inside rolls back and is returned. */
  async function atomically<T>(body: (tx: postgres.TransactionSql) => Promise<T>): Promise<T> {
    try {
      return (await sql.begin(body)) as T
    } catch (error) {
      if (error instanceof Outcome) return error.value as T
      throw error
    }
  }

  async function reservationRow(tx: postgres.TransactionSql, subject: string): Promise<Row | undefined> {
    const rows = await tx<
      Row[]
    >`select ${columns} from edge.reservations r where r.key_subject = ${subject} for update of r`
    return rows[0]
  }

  /**
   * Drops a reservation that leaves without moving to the app (deleted by its Name Key or lapsed):
   * frees its name, drops its codes, and takes back the invite it counted. Its Telegram chat goes
   * with the row (`on delete cascade`); its Genesis Token stays spent (`on delete set null`). A lapse
   * passes `openedBefore`: the row goes only if its wave still opened before then, so a reservation
   * the same key made after the lapsed one left is never taken for it.
   */
  async function drop(tx: postgres.TransactionSql, subject: string, openedBefore?: Date): Promise<boolean> {
    const lapsing = openedBefore ? tx`and wave_opened_at < ${openedBefore}` : tx``
    const rows = await tx<{ handle: string; referrer_card: string | null }[]>`
      delete from edge.reservations where key_subject = ${subject} ${lapsing} returning handle, referrer_card`
    const row = rows[0]
    if (!row) return false
    await tx`delete from edge.names where handle = ${row.handle} and owner_subject = ${subject}`
    await tx`delete from edge.reservation_codes where handle = ${row.handle}`
    if (row.referrer_card) {
      await tx`update edge.reservations set invites = invites - 1 where card = ${row.referrer_card} and invites > 0`
    }
    return true
  }

  /** Gives the name of reservation `row` to `device`, keeping its member number with the name. */
  async function move(tx: postgres.TransactionSql, row: Row, device: string): Promise<void> {
    const moved = await tx`
      update edge.names set owner_subject = ${device}, member_no = ${row.member_no}
      where handle = ${row.handle} and owner_subject = ${row.key_subject} returning handle`
    if (moved.length === 0) throw new Outcome({ status: 'no_reservation' })
    await tx`delete from edge.reservations where handle = ${row.handle}`
    await tx`delete from edge.reservation_codes where handle = ${row.handle}`
  }

  /** Spends a code for the reservation `subject` holds as `handle`: the one the code was issued for. */
  async function spendCode(
    tx: postgres.TransactionSql,
    codeHash: string,
    kind: CodeKind,
    reservation: { handle: string; subject: string },
  ): Promise<'ok' | 'code_used' | 'code_expired'> {
    const used = await tx`
      update edge.reservation_codes set used_at = now()
      where code_hash = ${codeHash} and kind = ${kind}
        and handle = ${reservation.handle} and key_subject = ${reservation.subject}
        and used_at is null and declined_at is null and device_subject is null and expires_at > ${at()}
      returning 1`
    if (used.length > 0) return 'ok'
    const rows = await tx<{ used_at: Date | null; device_subject: string | null }[]>`
      select used_at, device_subject from edge.reservation_codes where code_hash = ${codeHash}`
    return rows[0]?.used_at || rows[0]?.device_subject ? 'code_used' : 'code_expired'
  }

  return {
    kind: 'postgres',
    async spend(id, expiresAt) {
      await sql`delete from edge.spent_proofs where expires_at < ${new Date(now() - SPENT_GRACE_MS)}`
      const rows = await sql`
        insert into edge.spent_proofs (id, expires_at) values (${id}, ${new Date(expiresAt)})
        on conflict do nothing returning id`
      return rows.length > 0
    },
    async admit(buckets, day) {
      await sql`delete from edge.reservation_limits where day < ${dayOf(now() - CLIENT_HASH_DAYS * 86_400_000)}::date`
      // Rows are taken in the order given (narrowest network first, the day's total last), the same
      // in every request, so two of them never wait on each other.
      return atomically<number | null>(async (tx) => {
        for (const [index, bucket] of buckets.entries()) {
          const rows = await tx<{ count: number }[]>`
            insert into edge.reservation_limits (client_hash, day, count) values (${bucket.hash}, ${day}::date, 1)
            on conflict (client_hash, day) do update set count = edge.reservation_limits.count + 1
            returning count`
          if ((rows[0]?.count ?? Number.POSITIVE_INFINITY) > bucket.limit) throw new Outcome(index)
        }
        return null
      })
    },
    async release(hashes, day) {
      // One statement each, outside a transaction: never two rows held at once.
      for (const hash of hashes) {
        await sql`
          update edge.reservation_limits set count = count - 1
          where client_hash = ${hash} and day = ${day}::date and count > 0`
      }
    },
    async counted(hash, day) {
      const rows = await sql<{ count: number }[]>`
        select count from edge.reservation_limits where client_hash = ${hash} and day = ${day}::date`
      return rows[0]?.count ?? 0
    },
    async create(input) {
      try {
        return await atomically<CreateResult>(async (tx) => {
          await lockNameKey(tx, input.subject)
          const backs = await tx`select 1 from edge.reservations where backup_subject = ${input.subject}`
          if (backs.length > 0) return { status: 'key_has_reservation' }
          // A deleted account's name stays held (src/accounts.ts): its form answers `taken` here too.
          const inserted = await tx`
            insert into edge.names (handle, owner_subject)
            select ${input.handle}, ${input.subject}
            where not exists (
              select 1 from edge.name_holds
              where skeleton = ${skeleton(input.handle)} and held_until > ${new Date(now())})
            on conflict do nothing returning handle`
          if (inserted.length === 0) {
            const rows = await tx<{ handle: string; owner_subject: string }[]>`
              select handle, owner_subject from edge.names
              where handle = ${input.handle} or owner_subject = ${input.subject} or skeleton = ${skeleton(input.handle)}`
            if (rows.some((row) => row.owner_subject === input.subject)) return { status: 'key_has_reservation' }
            if (rows.some((row) => row.handle === input.handle)) return { status: 'taken' }
            return rows.length > 0 ? { status: 'look_alike' } : { status: 'taken' }
          }
          // An invite from the referrer's own network does not count.
          const referred = input.referrer
            ? await tx<{ card: string }[]>`
                update edge.reservations set invites = invites + 1
                where card = ${input.referrer} and (network_hash is null or network_hash is distinct from ${input.network})
                returning card`
            : []
          await tx`
            insert into edge.reservations
              (handle, key_subject, key_kind, color, card, referrer_card, network_hash, passkey_id, passkey_public_key,
                passkey_counter)
            values (${input.handle}, ${input.subject}, ${input.keyKind}, ${input.color}, ${input.card},
              ${referred[0]?.card ?? null}, ${input.network}, ${input.passkey?.id ?? null},
              ${input.passkey ? Buffer.from(input.passkey.publicKey) : null}, ${input.passkey?.counter ?? 0})`
          const rows = await tx<Row[]>`select ${columns} from edge.reservations r where r.handle = ${input.handle}`
          return { status: 'created', reservation: toReservation(rows[0] as Row) }
        })
      } catch (error) {
        if (isUniqueViolation(error, 'reservations_card_key')) return { status: 'card_in_use' }
        if (isUniqueViolation(error, 'reservations_passkey_id_key')) return { status: 'passkey_in_use' }
        throw error
      }
    },
    async bySubject(subject) {
      const rows = await sql<Row[]>`select ${columns} from edge.reservations r where r.key_subject = ${subject}`
      return rows[0] ? toReservation(rows[0]) : null
    },
    async byHandle(handle) {
      const rows = await sql<Row[]>`select ${columns} from edge.reservations r where r.handle = ${handle}`
      return rows[0] ? toReservation(rows[0]) : null
    },
    async primaryOf(subject) {
      const rows = await sql<{ key_subject: string }[]>`
        select key_subject from edge.reservations where backup_subject = ${subject}`
      return rows[0]?.key_subject ?? null
    },
    async setBackup(input) {
      try {
        return await atomically<BackupResult>(async (tx) => {
          if (input.backup !== null) {
            await lockNameKey(tx, input.backup)
            const holds = await tx`select 1 from edge.names where owner_subject = ${input.backup}`
            if (holds.length > 0) return 'key_has_reservation'
          }
          const rows = await tx`
            update edge.reservations set backup_subject = ${input.backup}
            where key_subject = ${input.subject} and key_kind = 'passkey' returning 1`
          if (rows.length === 0) return 'no_reservation'
          return input.backup === null ? 'removed' : 'set'
        })
      } catch (error) {
        if (isUniqueViolation(error, 'reservations_backup_subject_key')) return 'key_has_reservation'
        throw error
      }
    },
    async byCard(card) {
      const rows = await sql<Row[]>`select ${columns} from edge.reservations r where r.card = ${card}`
      return rows[0] ? toReservation(rows[0]) : null
    },
    async passkey(id) {
      const rows = await sql<{ passkey_public_key: Buffer; passkey_counter: string | number; key_subject: string }[]>`
        select passkey_public_key, passkey_counter, key_subject from edge.reservations where passkey_id = ${id}`
      const row = rows[0]
      return row
        ? {
            id,
            publicKey: new Uint8Array(row.passkey_public_key),
            counter: Number(row.passkey_counter),
            subject: row.key_subject,
          }
        : null
    },
    async setPasskeyCounter(id, counter) {
      await sql`update edge.reservations set passkey_counter = ${counter} where passkey_id = ${id}`
    },
    async delete(subject) {
      return atomically((tx) => drop(tx, subject))
    },
    async addCode(input) {
      await sql`delete from edge.reservation_codes where expires_at < ${new Date(now() - WATCH_KEEP_MS)}`
      await sql`
        insert into edge.reservation_codes (code_hash, watch, kind, handle, key_subject, expires_at, locale)
        values (${input.codeHash}, ${input.watch}, ${input.kind}, ${input.handle}, ${input.subject},
          ${new Date(input.expiresAt)}, ${input.locale ?? null})`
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
          const row = await reservationRow(tx, input.subject)
          if (!row) return { status: 'no_reservation' }
          await move(tx, row, input.device)
          return { status: 'transferred', reservation: toReservation(row) }
        })
      } catch (error) {
        if (isUniqueViolation(error, 'names_owner_subject_key')) return { status: 'key_has_name' }
        throw error
      }
    },
    async scan(input) {
      const expiresAt = now() + CODE_TTL_MS
      const rows = await sql`
        update edge.reservation_codes
        set device_subject = ${input.device}, device_tag = ${input.deviceTag}, expires_at = ${new Date(expiresAt)}
        where code_hash = ${input.codeHash} and kind = 'transfer'
          and handle = ${input.handle} and key_subject = ${input.subject}
          and used_at is null and declined_at is null and device_subject is null and expires_at > ${at()}
          and exists (
            select 1 from edge.reservations r where r.handle = ${input.handle} and r.key_subject = ${input.subject})
        returning 1`
      if (rows.length > 0) return { status: 'waiting', expiresAt }
      const found = await sql<{ used_at: Date | null; device_subject: string | null }[]>`
        select used_at, device_subject from edge.reservation_codes where code_hash = ${input.codeHash}`
      return { status: found[0]?.used_at || found[0]?.device_subject ? 'code_used' : 'code_expired' }
    },
    async confirm(input) {
      try {
        return await atomically<ConfirmResult>(async (tx) => {
          // The reservation first, then its code: the order every other path takes.
          const row = await reservationRow(tx, input.subject)
          const codes = await tx<(CodeRow & { code_hash: string })[]>`
            select code_hash, ${codeColumns} from edge.reservation_codes
            where watch = ${input.watch} and kind = 'transfer' and key_subject = ${input.subject} and handle = ${input.handle}
            for update`
          const code = codes[0]
          if (!code) return { status: 'no_code' }
          if (code.used_at || code.declined_at) return { status: 'code_used' }
          if (!code.device_subject || !code.device_tag) return { status: 'not_scanned' }
          if (code.expires_at.getTime() <= now()) return { status: 'code_expired' }
          if (!input.accept) {
            await tx`update edge.reservation_codes set declined_at = now() where code_hash = ${code.code_hash}`
            return { status: 'declined', deviceTag: code.device_tag }
          }
          if (!row || row.handle !== input.handle) return { status: 'no_reservation' }
          // The code outlives the reservation for its watcher: detached from the name, marked used.
          await tx`update edge.reservation_codes set used_at = now(), handle = null where code_hash = ${code.code_hash}`
          await move(tx, row, code.device_subject)
          return { status: 'transferred', reservation: toReservation(row), deviceTag: code.device_tag }
        })
      } catch (error) {
        if (isUniqueViolation(error, 'names_owner_subject_key')) return { status: 'key_has_name' }
        throw error
      }
    },
    async verifySeeker(input) {
      try {
        return await atomically<SeekerResult>(async (tx) => {
          const rows = await tx<{ handle: string; seeker_verified_at: Date | null }[]>`
            select handle, seeker_verified_at from edge.reservations where key_subject = ${input.subject} for update`
          const handle = rows[0]?.handle
          if (!handle) return { status: 'no_reservation' }
          const own = await tx<{ token_hash: string }[]>`
            select token_hash from edge.genesis_tokens where key_subject = ${input.subject}`
          let free = own[0]?.token_hash
          if (!free) {
            // A token spent once stays spent, whoever spent it and wherever that reservation went.
            const spent = await tx<{ token_hash: string }[]>`
              select token_hash from edge.genesis_tokens where token_hash = any(${input.tokenHashes})`
            free = input.tokenHashes.find((hash) => !spent.some((row) => row.token_hash === hash))
            if (!free) return { status: 'token_in_use' }
          }
          if (input.codeHash) {
            const state = await spendCode(tx, input.codeHash, 'seeker', { handle, subject: input.subject })
            if (state !== 'ok') throw new Outcome<SeekerResult>({ status: state })
          }
          if (own.length > 0 && rows[0]?.seeker_verified_at) {
            return { status: 'verified', verifiedAt: rows[0].seeker_verified_at.toISOString() }
          }
          if (own.length === 0) {
            await tx`insert into edge.genesis_tokens (token_hash, key_subject) values (${free}, ${input.subject})`
          }
          const updated = await tx<{ seeker_verified_at: Date }[]>`
            update edge.reservations set seeker_verified_at = now()
            where key_subject = ${input.subject} returning seeker_verified_at`
          return {
            status: 'verified',
            verifiedAt: (updated[0] as { seeker_verified_at: Date }).seeker_verified_at.toISOString(),
          }
        })
      } catch (error) {
        if (isUniqueViolation(error, 'genesis_tokens_pkey')) return { status: 'token_in_use' }
        throw error
      }
    },
    async sweep(input) {
      let opened = 0
      if (input.openWave > 0) {
        await sql`
          insert into edge.waves (wave, opened_at)
          select wave, ${at()} from generate_series(1, ${input.openWave}::int) as wave
          on conflict (wave) do nothing`
        // In batches: each one a short statement that holds only the rows it opens.
        for (let round = 0; round < OPEN_ROUNDS; round += 1) {
          const rows = await sql<{ count: number }[]>`
            with batch as (
              select r.handle from edge.reservations r
              where r.wave_opened_at is null and ${waveSql} <= ${input.openWave}
              limit ${OPEN_BATCH}
              for update skip locked
            ), opening as (
              update edge.reservations r set wave_opened_at = ${at()} from batch where r.handle = batch.handle returning 1
            )
            select count(*)::int as count from opening`
          const count = rows[0]?.count ?? 0
          opened += count
          if (count < OPEN_BATCH) break
        }
      }
      const cutoff = new Date(now() - input.termMs)
      const lapsing = await sql<{ key_subject: string }[]>`
        select key_subject from edge.reservations
        where wave_opened_at < ${cutoff} order by wave_opened_at limit ${input.limit}`
      let lapsed = 0
      for (const row of lapsing) if (await atomically((tx) => drop(tx, row.key_subject, cutoff))) lapsed += 1
      // After the last wave, neither a token nor an invite changes anyone's wave: their hashes go.
      let purged = 0
      const last = await sql<{ opened_at: Date }[]>`select opened_at from edge.waves where wave = ${LAST_WAVE}`
      if (last[0] && last[0].opened_at.getTime() + input.termMs < now()) {
        const tokens = await sql`delete from edge.genesis_tokens returning 1`
        const networks = await sql`
          update edge.reservations set network_hash = null where network_hash is not null returning 1`
        purged = tokens.length + networks.length
      }
      return { opened, lapsed, purged }
    },
    async telegramStart(input) {
      return atomically<TelegramStartResult>(async (tx) => {
        // Read the code, lock its reservation, then spend the code: the order every other path takes.
        const found = await tx<{ handle: string | null; key_subject: string; used_at: Date | null }[]>`
          select handle, key_subject, used_at from edge.reservation_codes
          where code_hash = ${input.codeHash} and kind = 'telegram'`
        const seen = found[0]
        if (!seen || seen.handle === null) return seen?.used_at ? 'code_used' : 'code_expired'
        const owner = await tx`
          select 1 from edge.reservations where handle = ${seen.handle} and key_subject = ${seen.key_subject}
          for update`
        const codes = await tx<{ handle: string | null; key_subject: string; locale: Locale | null }[]>`
          update edge.reservation_codes set used_at = now()
          where code_hash = ${input.codeHash} and kind = 'telegram' and used_at is null and expires_at > ${at()}
          returning handle, key_subject, locale`
        const code = codes[0]
        if (!code) {
          const again = await tx<{ used_at: Date | null }[]>`
            select used_at from edge.reservation_codes where code_hash = ${input.codeHash}`
          return again[0]?.used_at ? 'code_used' : 'code_expired'
        }
        if (owner.length === 0) throw new Outcome<TelegramStartResult>('code_expired')
        await tx`
          insert into edge.telegram_waits (key_subject, chat_id, locale, consent, consented_at)
          values (${code.key_subject}, ${input.chatId}, ${code.locale ?? 'en'}, ${input.consent}, ${at()})
          on conflict (key_subject) do update set chat_id = excluded.chat_id, locale = excluded.locale,
            consent = excluded.consent, consented_at = excluded.consented_at,
            attempts = case when edge.telegram_waits.claimed_at is null then 0 else edge.telegram_waits.attempts end`
        return 'connected'
      })
    },
    async telegramStop(chatId) {
      const rows = await sql`delete from edge.telegram_waits where chat_id = ${chatId} returning 1`
      return rows.length
    },
    async telegramUnlink(subject) {
      const rows = await sql`delete from edge.telegram_waits where key_subject = ${subject} returning 1`
      return rows.length > 0
    },
    async telegramDue(input) {
      const dropped = await sql`
        delete from edge.telegram_waits where claimed_at < ${new Date(now() - input.staleMs)} returning 1`
      if (input.openWave === 0) return { due: [], dropped: dropped.length }
      const rows = await sql<{ key_subject: string; chat_id: string | number; locale: Locale }[]>`
        update edge.telegram_waits set claimed_at = ${at()}
        where key_subject in (
          select w.key_subject from edge.telegram_waits w join edge.reservations r on r.key_subject = w.key_subject
          where w.claimed_at is null and (r.wave_opened_at is not null or ${waveSql} <= ${input.openWave})
          order by w.consented_at limit ${input.limit}
          for update of w skip locked)
        returning key_subject, chat_id, locale`
      return {
        due: rows.map((row) => ({ subject: row.key_subject, chatId: Number(row.chat_id), locale: row.locale })),
        dropped: dropped.length,
      }
    },
    async telegramSent(subject) {
      await sql`delete from edge.telegram_waits where key_subject = ${subject}`
    },
    async telegramRetry(subject, maxAttempts) {
      const rows = await sql<{ attempts: number }[]>`
        update edge.telegram_waits set claimed_at = null, attempts = attempts + 1
        where key_subject = ${subject} returning attempts`
      if ((rows[0]?.attempts ?? maxAttempts) < maxAttempts) return 'kept'
      await sql`delete from edge.telegram_waits where key_subject = ${subject}`
      return 'dropped'
    },
    async telegramRelease(subject) {
      await sql`update edge.telegram_waits set claimed_at = null where key_subject = ${subject}`
    },
    async close() {
      await sql.end({ timeout: 5 })
    },
  }
}
