// The operator panel (README «Operator panel»): read-only figures for the wallets in ADMIN_WALLETS.
// A wallet signs in with SIWS; the session is a stateless HMAC token that names the wallet, and every
// call checks that wallet against ADMIN_WALLETS again. The figures are counts and names only: never a
// key, a key subject, a wallet address, a network or token hash, a Telegram chat, a card code or an
// inbox. Traffic is the site's Web Analytics, read with a token that never leaves Edge. Reports are
// shown as the person who reported sent them (src/reports.ts), with the @name Edge read for the inbox.

import { createHmac, timingSafeEqual } from 'node:crypto'
import type { IncomingMessage } from 'node:http'

import postgres from 'postgres'

import { TtlCache } from './cache.ts'
import type { Fetch } from './coingecko.ts'
import type { AnalyticsAccess, EdgeConfig } from './config.ts'
import { HttpError, readJsonBody, sendJson } from './http.ts'
import { MemoryInboxStore, type InboxStore } from './inboxes.ts'
import { MemoryNameStore, type NameEntry, type NameStore } from './names.ts'
import { parseReportsQuery, type ReportStore } from './reports.ts'
import { dayOf, FOUNDER_LIMIT, MemoryReservationStore, waveOf, type ReservationStore } from './reservations.ts'
import type { Route } from './route.ts'
import { createWalletChallenge, verifyWalletSignIn, type SignInSite, type WalletSignIn } from './siws.ts'
import { MemoryWalletStore, type WalletStore } from './wallets.ts'

/** An operator session lives 30 minutes. */
export const ADMIN_SESSION_TTL_MS = 30 * 60_000
/** Every operator body is at most this long. */
export const ADMIN_BODY_LIMIT = 4096
export const NAMES_PAGE_DEFAULT = 50
export const NAMES_PAGE_MAX = 200
/** The figures by day cover this many UTC days up to today. */
export const DAILY_DAYS = 30
export const TRAFFIC_DAYS = [1, 7, 30, 90] as const
export type TrafficDays = (typeof TRAFFIC_DAYS)[number]
export const TRAFFIC_CACHE_MS = 60_000
export const TRAFFIC_TIMEOUT_MS = 10_000

const DAY_MS = 86_400_000

// ---------------------------------------------------------------------------------------------
// Sessions: `<expires>.<wallet>.<mac>`, no state. The wallet is checked against ADMIN_WALLETS at
// every call, so a wallet taken off the list loses its sessions at once.

const SESSION_PATTERN = /^(\d{10})\.([1-9A-HJ-NP-Za-km-z]{32,44})\.([A-Za-z0-9_-]{43})$/

function sessionMac(secret: Buffer, expires: string, wallet: string): string {
  return createHmac('sha256', secret).update(`operator-session-v1.${expires}.${wallet}`).digest('base64url')
}

export function createAdminSession(secret: Buffer, wallet: string, now: number): { token: string; expiresAt: string } {
  const expires = String(Math.floor((now + ADMIN_SESSION_TTL_MS) / 1000))
  return {
    token: `${expires}.${wallet}.${sessionMac(secret, expires, wallet)}`,
    expiresAt: new Date(Number(expires) * 1000).toISOString(),
  }
}

/** The wallet of a session this Edge issued, that has not expired and that ADMIN_WALLETS still lists. */
export function checkAdminSession(secret: Buffer, token: unknown, wallets: ReadonlySet<string>, now: number): string {
  const match = typeof token === 'string' ? SESSION_PATTERN.exec(token) : null
  if (!match) throw new HttpError(401, 'invalid_session', 'sign in to the operator panel')
  const [, expires = '', wallet = '', mac = ''] = match
  // The MAC is compared as text, so another spelling of the same bytes is no token either.
  const given = Buffer.from(mac)
  const expected = Buffer.from(sessionMac(secret, expires, wallet))
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) {
    throw new HttpError(401, 'invalid_session', 'the session was not issued by this server')
  }
  if (Number(expires) * 1000 < now) throw new HttpError(401, 'expired_session', 'the session expired; sign in again')
  if (!wallets.has(wallet)) throw new HttpError(403, 'not_admin', 'this wallet may not open the operator panel')
  return wallet
}

// ---------------------------------------------------------------------------------------------
// The figures. Each counts what the database holds now: a deleted or lapsed reservation leaves
// nothing behind. When a name moved to the app is not recorded, so nothing counts moves by day.

export interface OverviewFigures {
  waves: { wave: number; openedAt: string }[]
  reservations: {
    active: number
    today: number
    last7d: number
    founders: number
    highestNumber: number | null
    byWave: { 1: number; 2: number; 3: number }
    seekerVerified: number
    telegramWaiting: number
    invitesCounted: number
    movedToApp: number
  }
  names: { total: number; app: number }
  inboxes: number
  walletsLinked: number
  daily: { day: string; reservations: number; appNames: number }[]
}

export interface NamesQuery {
  /** The start of a name; empty for every name. */
  q: string
  /** Where the page before ended: its last name's time (UTC, microseconds) and the name. */
  cursor: { at: string; handle: string } | null
  limit: number
}

export interface NameItem {
  handle: string
  number: number | null
  color: string | null
  createdAt: string
  status: 'reserved' | 'app'
  wave: number | null
  invites: number | null
  telegram: boolean
  seeker: boolean
}

export interface NamesPage {
  total: number
  items: NameItem[]
  next: string | null
}

export interface OperatorStore {
  readonly kind: 'memory' | 'postgres'
  overview(now: number): Promise<OverviewFigures>
  names(query: NamesQuery): Promise<NamesPage>
  /** Closes the database connection, if any. */
  close?(): Promise<void>
}

/** Edge's UTC day boundaries (ms): the start of today, of the 7 days and of the DAILY_DAYS days up to today. */
function spanOf(now: number): { today: number; week: number; month: number } {
  const today = Math.floor(now / DAY_MS) * DAY_MS
  return { today, week: today - 6 * DAY_MS, month: today - (DAILY_DAYS - 1) * DAY_MS }
}

/** The DAILY_DAYS days from `month`, oldest first, with zeros for a day with nothing. */
function dailyOf(
  month: number,
  counts: ReadonlyMap<string, { reservations: number; appNames: number }>,
): OverviewFigures['daily'] {
  return Array.from({ length: DAILY_DAYS }, (_, index) => {
    const day = dayOf(month + index * DAY_MS)
    const count = counts.get(day)
    return { day, reservations: count?.reservations ?? 0, appNames: count?.appNames ?? 0 }
  })
}

const CURSOR_TEXT = /^((\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})\.\d{6}Z)\|([a-z0-9_]{1,20})$/

function encodeCursor(at: string, handle: string): string {
  return Buffer.from(`${at}|${handle}`, 'utf8').toString('base64url')
}

/** A cursor this route gave out, or null for the first page. */
function parseCursor(value: unknown): NamesQuery['cursor'] {
  if (value === undefined || value === null || value === '') return null
  const text =
    typeof value === 'string' && /^[A-Za-z0-9_-]{1,80}$/.test(value)
      ? Buffer.from(value, 'base64url').toString('utf8')
      : ''
  const match = CURSOR_TEXT.exec(text)
  const [, at = '', year = '', month = '', day = '', hour = '', minute = '', second = '', handle = ''] = match ?? []
  const time = new Date(
    Date.UTC(Number(year), Number(month) - 1, Number(day), Number(hour), Number(minute), Number(second)),
  )
  // A real moment only: 2026-02-30 or 24:00 would otherwise reach the database and fail there.
  if (!match || time.toISOString().slice(0, 19) !== at.slice(0, 19)) {
    throw new HttpError(400, 'invalid_cursor', 'cursor: the next of the page before')
  }
  return { at, handle }
}

export function parseNamesQuery(body: Record<string, unknown>): NamesQuery {
  const q =
    body.q === undefined || body.q === null
      ? ''
      : typeof body.q === 'string'
        ? body.q.trim().replace(/^@/, '').toLowerCase()
        : null
  if (q === null || (q !== '' && !/^[a-z0-9_]{1,20}$/.test(q))) {
    throw new HttpError(400, 'invalid_query', 'q: the start of a name, a–z, 0–9 and _, up to 20')
  }
  const limit = body.limit === undefined || body.limit === null ? NAMES_PAGE_DEFAULT : body.limit
  if (typeof limit !== 'number' || !Number.isInteger(limit) || limit < 1 || limit > NAMES_PAGE_MAX) {
    throw new HttpError(400, 'invalid_limit', `limit: 1–${NAMES_PAGE_MAX}`)
  }
  return { q, cursor: parseCursor(body.cursor), limit }
}

/** A name that came from a reservation: on the site still (a Name Key owns it) or moved with its number. */
const fromReservation = (name: NameEntry) => !name.subject.startsWith('k1_') || name.memberNo !== null

/** A time in the form the cursor carries: UTC with microseconds, as Postgres keeps it. */
const atKey = (ms: number) => new Date(ms).toISOString().replace('Z', '000Z')

/** For tests and local development: the figures of the stores in memory. */
export class MemoryOperatorStore implements OperatorStore {
  readonly kind = 'memory'
  private readonly registry: MemoryNameStore
  private readonly reservations: MemoryReservationStore
  private readonly wallets: MemoryWalletStore
  private readonly inboxes: MemoryInboxStore

  constructor(stores: {
    names: MemoryNameStore
    reservations: MemoryReservationStore
    wallets: MemoryWalletStore
    inboxes: MemoryInboxStore
  }) {
    this.registry = stores.names
    this.reservations = stores.reservations
    this.wallets = stores.wallets
    this.inboxes = stores.inboxes
  }

  async overview(now: number): Promise<OverviewFigures> {
    const { today, week, month } = spanOf(now)
    const site = this.reservations.entries()
    const names = this.registry.entries()
    const held = [
      ...site.map((reservation) => reservation.memberNo),
      ...names.flatMap((name) => (name.memberNo === null ? [] : [name.memberNo])),
    ]
    const byWave = { 1: 0, 2: 0, 3: 0 }
    for (const reservation of site) byWave[waveOf(reservation)] += 1
    const counts = new Map<string, { reservations: number; appNames: number }>()
    for (const name of names) {
      if (name.createdAt < month) continue
      const count = counts.get(dayOf(name.createdAt)) ?? { reservations: 0, appNames: 0 }
      if (fromReservation(name)) count.reservations += 1
      else count.appNames += 1
      counts.set(dayOf(name.createdAt), count)
    }
    return {
      waves: this.reservations
        .waveTimes()
        .map(({ wave, openedAt }) => ({ wave, openedAt: new Date(openedAt).toISOString() })),
      reservations: {
        active: site.length,
        today: names.filter((name) => fromReservation(name) && name.createdAt >= today).length,
        last7d: names.filter((name) => fromReservation(name) && name.createdAt >= week).length,
        founders: held.filter((number) => number <= FOUNDER_LIMIT).length,
        highestNumber: held.reduce<number | null>(
          (highest, number) => (highest === null || number > highest ? number : highest),
          null,
        ),
        byWave,
        seekerVerified: site.filter((reservation) => reservation.seekerVerifiedAt !== null).length,
        telegramWaiting: site.filter((reservation) => reservation.telegram).length,
        invitesCounted: site.reduce((sum, reservation) => sum + reservation.invites, 0),
        movedToApp: names.filter((name) => name.memberNo !== null).length,
      },
      names: { total: names.length, app: names.filter((name) => name.subject.startsWith('k1_')).length },
      inboxes: this.inboxes.count(),
      walletsLinked: this.wallets.entries().length,
      daily: dailyOf(month, counts),
    }
  }

  async names(query: NamesQuery): Promise<NamesPage> {
    const site = new Map(this.reservations.entries().map((reservation) => [reservation.handle, reservation]))
    const badges = new Set(this.wallets.entries().flatMap((wallet) => (wallet.seeker ? [wallet.subject] : [])))
    const before = (a: { at: string; handle: string }, b: { at: string; handle: string }) =>
      a.at < b.at || (a.at === b.at && a.handle < b.handle)
    const matching = this.registry
      .entries()
      .filter((name) => name.handle.startsWith(query.q))
      .map((name) => ({ name, at: atKey(name.createdAt), handle: name.handle }))
      .sort((a, b) => (before(a, b) ? 1 : before(b, a) ? -1 : 0))
    const cursor = query.cursor
    const after = cursor ? matching.filter((entry) => before(entry, cursor)) : matching
    const page = after.slice(0, query.limit)
    const last = page[page.length - 1]
    return {
      total: matching.length,
      items: page.map(({ name }): NameItem => {
        const reservation = site.get(name.handle)
        const app = name.subject.startsWith('k1_')
        return {
          handle: name.handle,
          number: reservation?.memberNo ?? name.memberNo,
          color: reservation?.color ?? null,
          createdAt: new Date(name.createdAt).toISOString(),
          status: app ? 'app' : 'reserved',
          wave: reservation ? waveOf(reservation) : null,
          invites: reservation ? reservation.invites : null,
          telegram: reservation?.telegram ?? false,
          seeker: app ? badges.has(name.subject) : (reservation?.seekerVerifiedAt ?? null) !== null,
        }
      }),
      next: after.length > query.limit && last ? encodeCursor(last.at, last.handle) : null,
    }
  }
}

type NameRow = {
  handle: string
  app: boolean
  number: string | null
  color: string | null
  created_at: Date
  at: string
  wave: number | null
  invites: number | null
  telegram: boolean
  seeker: boolean
}

/**
 * The figures in Postgres, from the tables Edge already has (`edge.names`, `edge.reservations`,
 * `edge.telegram_waits`, `edge.waves`, `edge.wallets`, `edge.inboxes`): `select` only. One answer
 * is read from one snapshot, so its figures agree with each other.
 */
export function createPostgresOperatorStore(databaseUrl: string): OperatorStore {
  const sql = postgres(databaseUrl, {
    connect_timeout: 10,
    idle_timeout: 20,
    max: 1,
    prepare: false,
    ssl: 'require',
  })
  /** The wave of a reservation row `r`, as `waveOf` reckons it. */
  const waveSql = sql`(case when r.seeker_verified_at is not null or r.invites >= 3 then 1 when r.invites >= 1 then 2 else 3 end)`
  /** A name row `n` that came from a reservation: a Name Key owns it, or it moved with its number. */
  const reservedSql = sql`(n.owner_subject !~ '^k1_' or n.member_no is not null)`
  async function snapshot<T>(body: (tx: postgres.TransactionSql) => Promise<T>): Promise<T> {
    return (await sql.begin('isolation level repeatable read read only', body)) as T
  }

  return {
    kind: 'postgres',
    async overview(now) {
      const { today, week, month } = spanOf(now)
      return snapshot(async (tx) => {
        const [site] = await tx<
          {
            active: number
            founders: number
            highest: string | null
            wave1: number
            wave2: number
            wave3: number
            seeker: number
            invites: number
          }[]
        >`
          select count(*)::int as active,
            count(*) filter (where r.member_no <= ${FOUNDER_LIMIT})::int as founders,
            max(r.member_no)::text as highest,
            count(*) filter (where ${waveSql} = 1)::int as wave1,
            count(*) filter (where ${waveSql} = 2)::int as wave2,
            count(*) filter (where ${waveSql} = 3)::int as wave3,
            count(*) filter (where r.seeker_verified_at is not null)::int as seeker,
            coalesce(sum(r.invites), 0)::int as invites
          from edge.reservations r`
        const [registry] = await tx<
          {
            total: number
            app: number
            moved: number
            founders: number
            highest: string | null
            today: number
            last7d: number
          }[]
        >`
          select count(*)::int as total,
            count(*) filter (where n.owner_subject ~ '^k1_')::int as app,
            count(*) filter (where n.member_no is not null)::int as moved,
            count(*) filter (where n.member_no <= ${FOUNDER_LIMIT})::int as founders,
            max(n.member_no)::text as highest,
            count(*) filter (where ${reservedSql} and n.created_at >= ${new Date(today)})::int as today,
            count(*) filter (where ${reservedSql} and n.created_at >= ${new Date(week)})::int as last7d
          from edge.names n`
        const [others] = await tx<{ telegram: number; inboxes: number; wallets: number }[]>`
          select (select count(*) from edge.telegram_waits)::int as telegram,
            (select count(*) from edge.inboxes)::int as inboxes,
            (select count(*) from edge.wallets)::int as wallets`
        const waves = await tx<
          { wave: number; opened_at: Date }[]
        >`select wave, opened_at from edge.waves order by wave`
        const days = await tx<{ day: string; reservations: number; app_names: number }[]>`
          select to_char(n.created_at at time zone 'UTC', 'YYYY-MM-DD') as day,
            count(*) filter (where ${reservedSql})::int as reservations,
            count(*) filter (where not ${reservedSql})::int as app_names
          from edge.names n
          where n.created_at >= ${new Date(month)}
          group by 1`
        if (!site || !registry || !others) throw new Error('an aggregate came back without its row')
        const highest = [site.highest, registry.highest].flatMap((value) => (value === null ? [] : [Number(value)]))
        return {
          waves: waves.map((row) => ({ wave: Number(row.wave), openedAt: row.opened_at.toISOString() })),
          reservations: {
            active: site.active,
            today: registry.today,
            last7d: registry.last7d,
            founders: site.founders + registry.founders,
            highestNumber: highest.length > 0 ? Math.max(...highest) : null,
            byWave: { 1: site.wave1, 2: site.wave2, 3: site.wave3 },
            seekerVerified: site.seeker,
            telegramWaiting: others.telegram,
            invitesCounted: site.invites,
            movedToApp: registry.moved,
          },
          names: { total: registry.total, app: registry.app },
          inboxes: others.inboxes,
          walletsLinked: others.wallets,
          daily: dailyOf(
            month,
            new Map(days.map((row) => [row.day, { reservations: row.reservations, appNames: row.app_names }])),
          ),
        }
      })
    },
    async names(query) {
      const match = query.q ? sql`starts_with(n.handle, ${query.q})` : sql`true`
      // Ties in time go by the name's bytes ("C"), the same order in every database and in memory.
      const after = query.cursor
        ? sql`and (n.created_at, n.handle collate "C") < (${query.cursor.at}::timestamptz, ${query.cursor.handle})`
        : sql``
      return snapshot(async (tx) => {
        const [count] = await tx<{ total: number }[]>`select count(*)::int as total from edge.names n where ${match}`
        const rows = await tx<NameRow[]>`
          select n.handle,
            n.owner_subject ~ '^k1_' as app,
            coalesce(r.member_no, n.member_no)::text as number,
            r.color,
            n.created_at,
            to_char(n.created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as at,
            case when r.handle is null then null else ${waveSql} end as wave,
            r.invites,
            exists (select 1 from edge.telegram_waits w where w.key_subject = r.key_subject) as telegram,
            case when n.owner_subject ~ '^k1_'
              then exists (select 1 from edge.wallets a where a.owner_subject = n.owner_subject and a.sgt_mint is not null)
              else r.seeker_verified_at is not null end as seeker
          from edge.names n
          left join edge.reservations r on r.handle = n.handle
          where ${match} ${after}
          order by n.created_at desc, n.handle collate "C" desc
          limit ${query.limit + 1}`
        const page = rows.slice(0, query.limit)
        const last = page[page.length - 1]
        return {
          total: count?.total ?? 0,
          items: page.map((row): NameItem => ({
            handle: row.handle,
            number: row.number === null ? null : Number(row.number),
            color: row.color,
            createdAt: row.created_at.toISOString(),
            status: row.app ? 'app' : 'reserved',
            wave: row.wave === null ? null : Number(row.wave),
            invites: row.invites,
            telegram: row.telegram,
            seeker: row.seeker === true,
          })),
          next: rows.length > query.limit && last ? encodeCursor(last.at, last.handle) : null,
        }
      })
    },
    async close() {
      await sql.end({ timeout: 5 })
    },
  }
}

/** The figures from the stores Edge runs with: in Postgres the same database, in memory the same stores. */
export function createOperatorStore(
  databaseUrl: string | undefined,
  stores: { names: NameStore; reservations: ReservationStore; wallets: WalletStore; inboxes: InboxStore },
): OperatorStore {
  if (databaseUrl && stores.names.kind === 'postgres') return createPostgresOperatorStore(databaseUrl)
  const { names, reservations, wallets, inboxes } = stores
  if (
    names instanceof MemoryNameStore &&
    reservations instanceof MemoryReservationStore &&
    wallets instanceof MemoryWalletStore &&
    inboxes instanceof MemoryInboxStore
  ) {
    return new MemoryOperatorStore({ names, reservations, wallets, inboxes })
  }
  throw new Error('the operator panel reads the stores Edge runs with: all in memory or all in Postgres')
}

// ---------------------------------------------------------------------------------------------
// Traffic: the site's Web Analytics, asked of the provider with Edge's token. Only the routes and
// breakdowns below are ever asked; nothing from a request reaches the provider's address.

const ANALYTICS_ORIGIN = 'https://api.vercel.com'
const ANALYTICS_PATHS = ['visits/count', 'visits/aggregate', 'events/aggregate'] as const
type AnalyticsPath = (typeof ANALYTICS_PATHS)[number]
const ANALYTICS_BREAKDOWNS: Record<AnalyticsPath, readonly string[]> = {
  'visits/count': [],
  'visits/aggregate': ['day', 'referrerHostname', 'country', 'deviceType', 'requestPath', 'utmSource', 'utmCampaign'],
  'events/aggregate': ['eventName'],
}

export interface TrafficRow {
  value: string
  visitors: number
  pageviews: number
}

export interface TrafficReport {
  days: TrafficDays
  since: string
  until: string
  asOf: string
  totals: { visitors: number; pageviews: number }
  daily: { day: string; visitors: number; pageviews: number }[]
  referrers: TrafficRow[]
  countries: TrafficRow[]
  devices: TrafficRow[]
  pages: TrafficRow[]
  events: { name: string; count: number; visitors: number }[] | null
  eventsAvailable: boolean
  utm: { sources: TrafficRow[]; campaigns: TrafficRow[] } | null
  utmAvailable: boolean
}

/** The provider answered 402: the plan does not include this section. */
const NOT_IN_PLAN = Symbol('not in plan')

const unavailable = () =>
  new HttpError(502, 'traffic_unavailable', 'traffic data is unavailable right now; try again later')

/** A count from the provider: a whole number, or 0 for anything else. */
function count(value: unknown): number {
  if (typeof value === 'number' && Number.isFinite(value) && value >= 0) return Math.round(value)
  if (typeof value === 'string' && /^\d{1,15}$/.test(value)) return Number(value)
  return 0
}

/** A label from the provider (a host, a path, an event name), kept short. */
function label(value: unknown): string {
  return typeof value === 'string' ? value.slice(0, 300) : typeof value === 'number' ? String(value) : ''
}

function rowsOf(answer: unknown): Record<string, unknown>[] {
  const data = (answer as { data?: unknown } | null)?.data
  return Array.isArray(data)
    ? data.filter(
        (row): row is Record<string, unknown> => row !== null && typeof row === 'object' && !Array.isArray(row),
      )
    : []
}

function breakdown(answer: unknown, dimension: string): TrafficRow[] {
  return rowsOf(answer).map((row) => ({
    value: label(row[dimension]),
    visitors: count(row.visitors),
    pageviews: count(row.pageviews),
  }))
}

/** A card page, `/c/<code>/`: its path names a card code. */
const CARD_PAGE = /^\/c\/[^/]+\/?$/
export const CARD_PAGES_ROW = '/c/…'

/**
 * Every card page as one row, so no card code leaves Edge (README «Traffic»): its pageviews and visitors are
 * summed (a person who opened two cards counts twice), and the rows are ordered by pageviews again.
 */
export function withoutCardCodes(rows: TrafficRow[]): TrafficRow[] {
  const pages: TrafficRow[] = []
  let cards: TrafficRow | null = null
  for (const row of rows) {
    if (!CARD_PAGE.test(row.value)) {
      pages.push(row)
      continue
    }
    if (!cards) {
      cards = { value: CARD_PAGES_ROW, visitors: 0, pageviews: 0 }
      pages.push(cards)
    }
    cards.visitors += row.visitors
    cards.pageviews += row.pageviews
  }
  return pages.sort((a, b) => b.pageviews - a.pageviews)
}

/** The UTC day of a provider time bucket, or null. */
function dayKey(value: unknown): string | null {
  const time = typeof value === 'number' ? value : typeof value === 'string' ? Date.parse(value) : Number.NaN
  return Number.isFinite(time) ? dayOf(time) : null
}

export class TrafficClient {
  private readonly access: AnalyticsAccess | null
  private readonly fetchImpl: Fetch
  private readonly now: () => number
  private readonly log: (line: string) => void
  private readonly cache: TtlCache<Omit<TrafficReport, 'asOf'>>

  constructor(
    access: AnalyticsAccess | null,
    fetchImpl: Fetch = fetch,
    now: () => number = Date.now,
    log: (line: string) => void = () => undefined,
  ) {
    this.access = access
    this.fetchImpl = fetchImpl
    this.now = now
    this.log = log
    this.cache = new TtlCache<Omit<TrafficReport, 'asOf'>>(TRAFFIC_DAYS.length, now)
  }

  get configured(): boolean {
    return this.access !== null
  }

  async report(days: TrafficDays): Promise<TrafficReport> {
    const access = this.access
    if (!access) throw new HttpError(503, 'traffic_not_configured', 'the traffic source is not configured')
    const cached = await this.cache.get(String(days), TRAFFIC_CACHE_MS, () => this.load(access, days))
    return { ...cached.value, asOf: new Date(cached.storedAt).toISOString() }
  }

  /** One allow-listed provider route; a 402 is a section the plan lacks, any other failure a 502. */
  private async ask(
    access: AnalyticsAccess,
    path: AnalyticsPath,
    span: { since: string; until: string },
    by?: { dimension: string; limit: number },
  ): Promise<unknown> {
    if (!ANALYTICS_PATHS.includes(path) || (by && !ANALYTICS_BREAKDOWNS[path].includes(by.dimension))) {
      throw new Error('not an allowed analytics query')
    }
    const url = new URL(`/v1/query/web-analytics/${path}`, ANALYTICS_ORIGIN)
    url.searchParams.set('projectId', access.projectId)
    url.searchParams.set('teamId', access.teamId)
    url.searchParams.set('since', span.since)
    url.searchParams.set('until', span.until)
    if (by) {
      url.searchParams.set('by', by.dimension)
      url.searchParams.set('limit', String(by.limit))
    }
    let response: Response
    try {
      response = await this.fetchImpl(url.toString(), {
        headers: { accept: 'application/json', authorization: `Bearer ${access.token}` },
        signal: AbortSignal.timeout(TRAFFIC_TIMEOUT_MS),
      })
    } catch (error) {
      // Neither the address nor the token: only what went wrong.
      this.log(
        `traffic upstream ${(error as { name?: unknown } | null)?.name === 'TimeoutError' ? 'timeout' : 'unreachable'}`,
      )
      throw unavailable()
    }
    if (response.status === 402) {
      await response.body?.cancel()
      return NOT_IN_PLAN
    }
    if (!response.ok) {
      this.log(`traffic upstream ${response.status}`)
      await response.body?.cancel()
      throw unavailable()
    }
    try {
      return await response.json()
    } catch {
      this.log('traffic upstream unreadable')
      throw unavailable()
    }
  }

  private async load(access: AnalyticsAccess, days: TrafficDays): Promise<Omit<TrafficReport, 'asOf'>> {
    const today = Math.floor(this.now() / DAY_MS) * DAY_MS
    const first = today - (days - 1) * DAY_MS
    const span = { since: new Date(first).toISOString(), until: new Date(today + DAY_MS).toISOString() }
    const [totals, byDay, referrers, countries, devices, pages, events, sources, campaigns] = await Promise.all([
      this.ask(access, 'visits/count', span),
      this.ask(access, 'visits/aggregate', span, { dimension: 'day', limit: 100 }),
      this.ask(access, 'visits/aggregate', span, { dimension: 'referrerHostname', limit: 10 }),
      this.ask(access, 'visits/aggregate', span, { dimension: 'country', limit: 10 }),
      this.ask(access, 'visits/aggregate', span, { dimension: 'deviceType', limit: 10 }),
      this.ask(access, 'visits/aggregate', span, { dimension: 'requestPath', limit: 10 }),
      this.ask(access, 'events/aggregate', span, { dimension: 'eventName', limit: 20 }),
      this.ask(access, 'visits/aggregate', span, { dimension: 'utmSource', limit: 10 }),
      this.ask(access, 'visits/aggregate', span, { dimension: 'utmCampaign', limit: 10 }),
    ])
    // Pageviews are in every plan: without them there is nothing to show.
    if ([totals, byDay, referrers, countries, devices, pages].includes(NOT_IN_PLAN)) {
      this.log('traffic upstream 402')
      throw unavailable()
    }
    const total = (totals as { data?: Record<string, unknown> } | null)?.data
    const perDay = new Map<string, { visitors: number; pageviews: number }>()
    for (const row of rowsOf(byDay)) {
      const day = dayKey(row.timestamp ?? row.day)
      if (day) perDay.set(day, { visitors: count(row.visitors), pageviews: count(row.pageviews) })
    }
    const utm =
      sources === NOT_IN_PLAN || campaigns === NOT_IN_PLAN
        ? null
        : { sources: breakdown(sources, 'utmSource'), campaigns: breakdown(campaigns, 'utmCampaign') }
    return {
      days,
      since: span.since,
      until: span.until,
      totals: { visitors: count(total?.visitors), pageviews: count(total?.pageviews) },
      daily: Array.from({ length: days }, (_, index) => {
        const day = dayOf(first + index * DAY_MS)
        return { day, ...(perDay.get(day) ?? { visitors: 0, pageviews: 0 }) }
      }),
      referrers: breakdown(referrers, 'referrerHostname'),
      countries: breakdown(countries, 'country'),
      devices: breakdown(devices, 'deviceType'),
      pages: withoutCardCodes(breakdown(pages, 'requestPath')),
      events:
        events === NOT_IN_PLAN
          ? null
          : rowsOf(events).map((row) => ({
              name: label(row.eventName),
              count: count(row.count),
              visitors: count(row.visitors),
            })),
      eventsAvailable: events !== NOT_IN_PLAN,
      utm,
      utmAvailable: utm !== null,
    }
  }
}

function parseDays(value: unknown): TrafficDays {
  const days = TRAFFIC_DAYS.find((allowed) => allowed === value)
  if (days === undefined) throw new HttpError(400, 'invalid_days', 'days: 1, 7, 30 or 90')
  return days
}

// ---------------------------------------------------------------------------------------------
// Routes. Without a wallet in ADMIN_WALLETS there are none: every /admin/* path answers 404.

export interface OperatorRouteDeps {
  config: EdgeConfig
  now: () => number
  /** The wallet store spends the sign-in nonces, as for the app's wallet binding. */
  wallets: WalletStore
  operator: OperatorStore
  traffic: TrafficClient
  /** Reports, read only: the panel never changes or deletes one (G-13). */
  reports: ReportStore
}

export function operatorRoutes({ config, now, wallets, operator, traffic, reports }: OperatorRouteDeps): Route[] {
  const admins = config.admin.wallets
  if (admins.size === 0) return []
  const secret = config.auth.challengeSecret
  const site: SignInSite = {
    domain: config.wallet.signIn.domain,
    uri: `${config.wallet.signIn.uri.replace(/\/+$/, '')}/admin/`,
  }

  async function bodyOf(req: IncomingMessage): Promise<Record<string, unknown>> {
    const body = await readJsonBody(req, ADMIN_BODY_LIMIT)
    return body !== null && typeof body === 'object' && !Array.isArray(body) ? (body as Record<string, unknown>) : {}
  }

  /** The body of a call that needs a session, once its token holds. */
  async function signedIn(req: IncomingMessage): Promise<Record<string, unknown>> {
    const body = await bodyOf(req)
    checkAdminSession(secret, body.token, admins, now())
    return body
  }

  return [
    {
      method: 'POST',
      name: '/admin/challenge',
      pattern: /^\/admin\/challenge$/,
      handler: async ({ res }) => sendJson(res, 200, createWalletChallenge(secret, site, now(), 'admin')),
    },
    {
      method: 'POST',
      name: '/admin/session',
      pattern: /^\/admin\/session$/,
      handler: async ({ req, res }) => {
        const body = await bodyOf(req)
        const wallet = (body.wallet && typeof body.wallet === 'object' ? body.wallet : {}) as WalletSignIn
        const signIn = verifyWalletSignIn(wallet, secret, site, now(), 'admin')
        // Spent before the list is checked: a refused sign-in cannot be tried again either.
        if (!(await wallets.spendNonce(signIn.nonce, signIn.nonceExpiresAt))) {
          throw new HttpError(409, 'nonce_used', 'this sign-in was used already; start again')
        }
        if (!admins.has(signIn.address))
          throw new HttpError(403, 'not_admin', 'this wallet may not open the operator panel')
        sendJson(res, 200, createAdminSession(secret, signIn.address, now()))
      },
    },
    {
      method: 'POST',
      name: '/admin/overview',
      pattern: /^\/admin\/overview$/,
      handler: async ({ req, res }) => {
        await signedIn(req)
        const asOf = now()
        const figures = await operator.overview(asOf)
        sendJson(res, 200, {
          asOf: new Date(asOf).toISOString(),
          switches: {
            reservations: config.reservations.enabled ? 'on' : 'off',
            openWave: config.reservations.openWave,
          },
          ...figures,
        })
      },
    },
    {
      method: 'POST',
      name: '/admin/names',
      pattern: /^\/admin\/names$/,
      handler: async ({ req, res }) => sendJson(res, 200, await operator.names(parseNamesQuery(await signedIn(req)))),
    },
    {
      method: 'POST',
      name: '/admin/traffic',
      pattern: /^\/admin\/traffic$/,
      handler: async ({ req, res }) => sendJson(res, 200, await traffic.report(parseDays((await signedIn(req)).days))),
    },
    {
      // Newest first. Every page says the messages are the reporter's word: the server cannot check them.
      method: 'POST',
      name: '/admin/reports',
      pattern: /^\/admin\/reports$/,
      handler: async ({ req, res }) => {
        const page = await reports.page(parseReportsQuery(await signedIn(req)))
        sendJson(res, 200, { ...page, unverified: true })
      },
    },
  ]
}
