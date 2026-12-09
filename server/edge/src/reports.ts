// Reports (SOCIAL «Блок, скарга, видалення облікового запису», MESSAGING «Спам і скарги без читання
// вмісту»). Chats are end-to-end encrypted, so Edge never reads them: a report holds only what the
// person who reports chose to send from their own phone — the reason and the messages they marked —
// and the operator panel shows it with the note that the server cannot prove those messages are real
// (MLS has no message franking).
//
// Edge adds one fact of its own: the @name that held the reported inbox when the report came, read
// from the inbox bindings in the same statement that stores the report, so nobody can ask Edge whose
// an inbox is. The answer to the person who reports is the same whoever the inbox belongs to.

import postgres from 'postgres'

import { HttpError } from './http.ts'
import { MemoryInboxStore } from './inboxes.ts'
import { MemoryNameStore } from './names.ts'

const DAY_MS = 86_400_000

/**
 * How long Edge keeps a report: PRIVACY «Строки зберігання», row «Скарги» — 30 days, also when the
 * account of the person who reported or of the reported person is deleted sooner. The sweep then
 * deletes it.
 */
export const REPORT_KEEP_MS = 30 * DAY_MS
/** A report carries at most this many messages, each at most this long (UTF-16 units). */
export const REPORT_MAX_MESSAGES = 20
export const REPORT_MAX_TEXT = 4000
/**
 * The report as the app sends it (a JSON text), at most this many bytes in UTF-8. One budget with the
 * app: its builder (src/features/chats/util/report.ts) cuts the marked messages to fit it.
 */
export const REPORT_MAX_BYTES = 32 * 1024
/**
 * Reports one account may send in a day, and reports Edge stores in a day from everyone together.
 * Counted by the store from the reports it holds (the last 24 hours), so every instance counts the same.
 * An account reports one inbox once a day.
 */
export const REPORTS_PER_DAY = 20
export const REPORTS_PER_DAY_ALL = 1000
/** Reports the sweep deletes per statement, and the most statements in one run; the rest wait for the next run. */
export const REPORT_SWEEP_BATCH = 500
export const REPORT_SWEEP_BATCHES = 10
/** The panel counts the reports about the same account over this many days before each one. */
export const REPORT_WINDOW_DAYS = 7
export const REPORTS_PAGE_DEFAULT = 20
export const REPORTS_PAGE_MAX = 50

export const REPORT_REASONS = ['spam', 'scam', 'abuse', 'other'] as const
export type ReportReason = (typeof REPORT_REASONS)[number]

export interface ReportMessage {
  /** The message's id in the chat: the order in the conversation, never shown to the operator. */
  id: string
  sentAt: string
  /** Whose message it is: the reported person's, or one of the reporter's own for context. */
  author: 'reported' | 'reporter'
  text: string
}

/** A report as the app sends it: version 1. */
export interface ReportBody {
  inboxId: string
  conversationId: string
  reason: ReportReason
  messages: ReportMessage[]
}

const OPAQUE_ID = /^[0-9a-f]{16,128}$/
const INBOX_ID = /^[0-9a-f]{64}$/

function fail(field: string, message: string): never {
  throw new HttpError(400, 'invalid_report', `${field}: ${message}`)
}

/** The report text the app signed, read strictly: unknown fields, an empty text or a long one are refused. */
export function parseReport(text: unknown, now: number): ReportBody {
  if (typeof text !== 'string' || text.length === 0) fail('report', 'the report as a JSON text')
  if (Buffer.byteLength(text, 'utf8') > REPORT_MAX_BYTES) fail('report', 'too long')
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    fail('report', 'not JSON')
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) fail('report', 'an object')
  const body = value as Record<string, unknown>
  const known = new Set(['v', 'inboxId', 'conversationId', 'reason', 'messages'])
  if (Object.keys(body).some((key) => !known.has(key))) fail('report', 'unknown fields')
  if (body.v !== 1) fail('v', 'version 1')
  // Every field of the report text answers `invalid_report`, the inbox too.
  if (typeof body.inboxId !== 'string' || !INBOX_ID.test(body.inboxId)) fail('inboxId', '64 lowercase hex characters')
  const inboxId = body.inboxId
  if (typeof body.conversationId !== 'string' || !OPAQUE_ID.test(body.conversationId)) fail('conversationId', 'hex id')
  const reason = REPORT_REASONS.find((candidate) => candidate === body.reason)
  if (!reason) fail('reason', REPORT_REASONS.join(', '))
  if (!Array.isArray(body.messages) || body.messages.length > REPORT_MAX_MESSAGES) {
    fail('messages', `0–${REPORT_MAX_MESSAGES} messages`)
  }
  const seen = new Set<string>()
  const messages = (body.messages as unknown[]).map((item, index): ReportMessage => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) fail(`messages[${index}]`, 'an object')
    const message = item as Record<string, unknown>
    if (Object.keys(message).some((key) => !['id', 'sentAt', 'author', 'text'].includes(key))) {
      fail(`messages[${index}]`, 'unknown fields')
    }
    if (typeof message.id !== 'string' || !OPAQUE_ID.test(message.id)) fail(`messages[${index}].id`, 'hex id')
    if (seen.has(message.id)) fail(`messages[${index}].id`, 'twice')
    seen.add(message.id)
    const sentAt = typeof message.sentAt === 'string' ? Date.parse(message.sentAt) : Number.NaN
    // A message from the future is not one the person saw; a day of clock drift is allowed.
    if (!Number.isFinite(sentAt) || sentAt > now + DAY_MS) fail(`messages[${index}].sentAt`, 'an ISO time')
    if (message.author !== 'reported' && message.author !== 'reporter') {
      fail(`messages[${index}].author`, 'reported or reporter')
    }
    if (typeof message.text !== 'string' || message.text.length === 0 || message.text.length > REPORT_MAX_TEXT) {
      fail(`messages[${index}].text`, `1–${REPORT_MAX_TEXT} characters`)
    }
    // The messages are kept as jsonb, which holds neither U+0000 nor half of a surrogate pair. The app
    // replaces both before it shows the report, so a text with one was not built by the app.
    if (message.text.includes('\u0000') || !message.text.isWellFormed()) {
      fail(`messages[${index}].text`, 'no U+0000 and no lone surrogate')
    }
    return { author: message.author, id: message.id, sentAt: new Date(sentAt).toISOString(), text: message.text }
  })
  return { conversationId: body.conversationId as string, inboxId, messages, reason }
}

/** One report as the operator panel shows it: no inbox, no key subject, no message or conversation id. */
export interface ReportItem {
  id: string
  receivedAt: string
  reason: ReportReason
  /** The @name that held the reported inbox when the report came; null when none did. */
  handle: string | null
  /** Whether that account still has its @name now: `active`, `deleted`, or `none` (no @name then). */
  account: 'active' | 'deleted' | 'none'
  /** Reports about the same account in the REPORT_WINDOW_DAYS up to this one, this one included. */
  window: { reports: number; reporters: number }
  messages: { sentAt: string; author: 'reported' | 'reporter'; text: string }[]
}

export interface ReportsPage {
  total: number
  items: ReportItem[]
  next: string | null
}

export interface ReportsQuery {
  /** The id of the last report of the page before; null for the newest. */
  before: string | null
  limit: number
}

export function parseReportsQuery(body: Record<string, unknown>): ReportsQuery {
  const before = body.cursor
  if (before !== undefined && before !== null && (typeof before !== 'string' || !/^[1-9][0-9]{0,17}$/.test(before))) {
    throw new HttpError(400, 'invalid_cursor', 'cursor: the next value of the page before')
  }
  const limit = body.limit === undefined ? REPORTS_PAGE_DEFAULT : Number(body.limit)
  if (!Number.isInteger(limit) || limit < 1 || limit > REPORTS_PAGE_MAX) {
    throw new HttpError(400, 'invalid_limit', `limit: 1–${REPORTS_PAGE_MAX}`)
  }
  return { before: typeof before === 'string' ? before : null, limit }
}

/** Whether a report was stored, and when not, which limit refused it and when it lets one in again. */
export type ReportAdded =
  | { status: 'stored' }
  /** This account reported this inbox in the last 24 hours. */
  | { status: 'repeat'; retryAfterMs: number }
  /** This account sent REPORTS_PER_DAY reports in the last 24 hours. */
  | { status: 'limited'; retryAfterMs: number }
  /** Everyone together sent REPORTS_PER_DAY_ALL reports in the last 24 hours. */
  | { status: 'full'; retryAfterMs: number }

/** The reports of the last 24 hours that decide whether one more is stored (times in ms). */
interface DayCounts {
  /** When this account last reported this inbox; null when it did not. */
  sameLast: number | null
  mine: number
  mineOldest: number | null
  all: number
  allOldest: number | null
}

/** The one rule both stores follow: a repeat first, then the account's day, then everyone's. */
function admit(day: DayCounts, now: number): ReportAdded {
  // A limit lets a report in again when the report that filled it is 24 hours old.
  const after = (since: number | null) => Math.max(1000, (since ?? now) + DAY_MS - now)
  if (day.sameLast !== null) return { status: 'repeat', retryAfterMs: after(day.sameLast) }
  if (day.mine >= REPORTS_PER_DAY) return { status: 'limited', retryAfterMs: after(day.mineOldest) }
  if (day.all >= REPORTS_PER_DAY_ALL) return { status: 'full', retryAfterMs: after(day.allOldest) }
  return { status: 'stored' }
}

export interface ReportStore {
  readonly kind: 'memory' | 'postgres'
  /**
   * Stores a report from `reporter` (a device key's subject), with the @name that holds its inbox now,
   * unless a limit of the last 24 hours refuses it (REPORTS_PER_DAY, REPORTS_PER_DAY_ALL, one report of
   * an inbox per account).
   */
  add(reporter: string, report: ReportBody): Promise<ReportAdded>
  /** Newest first, for the operator panel. */
  page(query: ReportsQuery): Promise<ReportsPage>
  /** Deletes the reports received before `before` (ms), in batches; how many went. */
  sweep(before: number): Promise<number>
  close?(): Promise<void>
}

interface StoredReport {
  id: number
  receivedAt: number
  reporter: string
  reportedInbox: string
  reportedSubject: string | null
  reportedHandle: string | null
  body: ReportBody
}

/** For tests and local development: reports live as long as the process, beside the memory registry. */
export class MemoryReportStore implements ReportStore {
  readonly kind = 'memory'
  private readonly rows: StoredReport[] = []
  private next = 1
  private readonly names: MemoryNameStore
  private readonly inboxes: MemoryInboxStore
  private readonly now: () => number

  constructor(stores: { names: MemoryNameStore; inboxes: MemoryInboxStore }, now: () => number) {
    this.names = stores.names
    this.inboxes = stores.inboxes
    this.now = now
  }

  async add(reporter: string, report: ReportBody): Promise<ReportAdded> {
    const at = this.now()
    const day = this.rows.filter((row) => row.receivedAt > at - DAY_MS)
    const mine = day.filter((row) => row.reporter === reporter)
    const same = mine.filter((row) => row.reportedInbox === report.inboxId)
    const oldest = (rows: StoredReport[]) => (rows.length > 0 ? Math.min(...rows.map((row) => row.receivedAt)) : null)
    const verdict = admit(
      {
        all: day.length,
        allOldest: oldest(day),
        mine: mine.length,
        mineOldest: oldest(mine),
        sameLast: same.length > 0 ? Math.max(...same.map((row) => row.receivedAt)) : null,
      },
      at,
    )
    if (verdict.status !== 'stored') return verdict
    const reportedSubject = this.inboxes.ownerOf(report.inboxId)
    const reportedHandle = reportedSubject ? await this.names.nameOf(reportedSubject) : null
    this.rows.push({
      body: report,
      id: this.next++,
      receivedAt: at,
      reportedHandle,
      reportedInbox: report.inboxId,
      reportedSubject,
      reporter,
    })
    return verdict
  }

  async page(query: ReportsQuery): Promise<ReportsPage> {
    const newest = [...this.rows].sort((a, b) => b.id - a.id)
    const from = query.before === null ? newest : newest.filter((row) => row.id < Number(query.before))
    const rows = from.slice(0, query.limit)
    const items = await Promise.all(
      rows.map(async (row): Promise<ReportItem> => {
        const key = (other: StoredReport) => other.reportedSubject ?? other.reportedInbox
        const window = this.rows.filter(
          (other) =>
            key(other) === key(row) &&
            other.receivedAt <= row.receivedAt &&
            other.receivedAt > row.receivedAt - REPORT_WINDOW_DAYS * DAY_MS,
        )
        const account =
          row.reportedSubject === null
            ? 'none'
            : (await this.names.nameOf(row.reportedSubject)) !== null
              ? 'active'
              : 'deleted'
        return {
          account,
          handle: row.reportedHandle,
          id: String(row.id),
          messages: row.body.messages.map(({ author, sentAt, text }) => ({ author, sentAt, text })),
          reason: row.body.reason,
          receivedAt: new Date(row.receivedAt).toISOString(),
          window: { reporters: new Set(window.map((other) => other.reporter)).size, reports: window.length },
        }
      }),
    )
    const last = rows.at(-1)
    return { items, next: last && from.length > rows.length ? String(last.id) : null, total: this.rows.length }
  }

  async sweep(before: number): Promise<number> {
    const kept = this.rows.filter((row) => row.receivedAt >= before)
    const removed = this.rows.length - kept.length
    this.rows.splice(0, this.rows.length, ...kept)
    return removed
  }
}

/**
 * Reports in Postgres (`edge.reports`, outside the schemas the data API exposes). The @name of the
 * reported inbox is read from `edge.inboxes` and `edge.names` inside the insert itself.
 *
 * The limits are counted from the table, in the transaction that stores the report: the reports of one
 * account go one at a time (an advisory lock on its subject), so its counts are exact on every
 * instance. The count for everyone has no lock of its own: two accounts at the same moment may each
 * pass it by one.
 */
export function createPostgresReportStore(databaseUrl: string, now: () => number = Date.now): ReportStore {
  const sql = postgres(databaseUrl, {
    connect_timeout: 10,
    idle_timeout: 20,
    max: 1,
    prepare: false,
    ssl: 'require',
  })
  type Row = {
    id: string
    received_at: Date
    reason: ReportReason
    reported_handle: string | null
    messages: ReportMessage[]
    account: 'active' | 'deleted' | 'none'
    reports: number
    reporters: number
  }
  return {
    kind: 'postgres',
    async add(reporter, report) {
      const messages = report.messages.map(({ author, id, sentAt, text }) => ({ author, id, sentAt, text }))
      return (await sql.begin(async (tx) => {
        const at = now()
        await tx`select pg_advisory_xact_lock(hashtextextended(${`lunko-report.${reporter}`}, 0))`
        const [day] = await tx<
          { same_last: Date | null; mine: number; mine_oldest: Date | null; everyone: number; oldest: Date | null }[]
        >`
          select
            max(received_at) filter (where reporter_subject = ${reporter} and reported_inbox = ${report.inboxId}) as same_last,
            (count(*) filter (where reporter_subject = ${reporter}))::int as mine,
            min(received_at) filter (where reporter_subject = ${reporter}) as mine_oldest,
            count(*)::int as everyone,
            min(received_at) as oldest
          from edge.reports
          where received_at > ${new Date(at - DAY_MS)}`
        const ms = (value: Date | null | undefined) => (value ? value.getTime() : null)
        const verdict = admit(
          {
            all: day?.everyone ?? 0,
            allOldest: ms(day?.oldest),
            mine: day?.mine ?? 0,
            mineOldest: ms(day?.mine_oldest),
            sameLast: ms(day?.same_last),
          },
          at,
        )
        if (verdict.status !== 'stored') return verdict
        await tx`
          insert into edge.reports
            (received_at, reporter_subject, reported_inbox, reported_subject, reported_handle, reason, conversation_id, messages)
          select ${new Date(at)}, ${reporter}, ${report.inboxId}, i.owner_subject, n.handle, ${report.reason},
            ${report.conversationId}, ${tx.json(messages)}
          from (select 1) as one
          left join edge.inboxes i on i.inbox_id = ${report.inboxId}
          left join edge.names n on n.owner_subject = i.owner_subject`
        return verdict
      })) as ReportAdded
    },
    async page(query) {
      return (await sql.begin('isolation level repeatable read read only', async (tx) => {
        const [count] = await tx<{ total: number }[]>`select count(*)::int as total from edge.reports`
        const before = query.before === null ? tx`` : tx`where r.id < ${query.before}::bigint`
        const rows = await tx<Row[]>`
          select r.id::text as id, r.received_at, r.reason, r.reported_handle, r.messages,
            case
              when r.reported_subject is null then 'none'
              when exists (select 1 from edge.names n where n.owner_subject = r.reported_subject) then 'active'
              else 'deleted'
            end as account,
            w.reports, w.reporters
          from edge.reports r
          cross join lateral (
            select count(*)::int as reports, count(distinct o.reporter_subject)::int as reporters
            from edge.reports o
            where coalesce(o.reported_subject, o.reported_inbox) = coalesce(r.reported_subject, r.reported_inbox)
              and o.received_at <= r.received_at
              and o.received_at > r.received_at - make_interval(days => ${REPORT_WINDOW_DAYS})
          ) as w
          ${before}
          order by r.id desc
          limit ${query.limit + 1}`
        const items = rows.slice(0, query.limit).map(
          (row): ReportItem => ({
            account: row.account,
            handle: row.reported_handle,
            id: row.id,
            messages: row.messages.map(({ author, sentAt, text }) => ({ author, sentAt, text })),
            reason: row.reason,
            receivedAt: row.received_at.toISOString(),
            window: { reporters: row.reporters, reports: row.reports },
          }),
        )
        return { items, next: rows.length > query.limit ? (items.at(-1)?.id ?? null) : null, total: count?.total ?? 0 }
      })) as ReportsPage
    },
    async sweep(before) {
      // In batches: each statement stays far inside the role's statement timeout.
      let removed = 0
      for (let batch = 0; batch < REPORT_SWEEP_BATCHES; batch += 1) {
        const rows = await sql`
          delete from edge.reports where id in (
            select id from edge.reports where received_at < ${new Date(before)}
            order by received_at limit ${REPORT_SWEEP_BATCH})
          returning 1`
        removed += rows.length
        if (rows.length < REPORT_SWEEP_BATCH) break
      }
      return removed
    },
    async close() {
      await sql.end({ timeout: 5 })
    },
  }
}

/** Reports beside the stores Edge runs with: in Postgres the same database, in memory the same registry. */
export function createReportStore(
  databaseUrl: string | undefined,
  stores: { names: { kind: 'memory' | 'postgres' }; inboxes: { kind: 'memory' | 'postgres' } },
  now: () => number,
): ReportStore {
  if (databaseUrl && stores.names.kind === 'postgres') return createPostgresReportStore(databaseUrl, now)
  const { names, inboxes } = stores
  if (names instanceof MemoryNameStore && inboxes instanceof MemoryInboxStore) {
    return new MemoryReportStore({ inboxes, names }, now)
  }
  throw new Error('reports are kept beside the stores Edge runs with: all in memory or all in Postgres')
}
