// The watcher. The scheduler calls `GET /cron/probe` with the cron secret (every ten minutes by default,
// scripts/build-vercel.mjs), and Edge makes one cheap read of each provider the app depends on:
//
//   rpc     the Solana mainnet RPC through Edge's own RPC path: `getSlot`, which only the provider
//           answers (the public endpoint stands in for light reads only, src/rpc.ts);
//   market  one SOL price from CoinGecko, past the cache;
//   swap    one DFlow quote of 0.01 SOL to USDC without a wallet: no transaction is built, nothing placed.
//
// A read that fails is tried once more a second later; only two failures in a row count. The operator's
// bot (the feedback bot, src/feedback.ts) says when a provider starts failing and when it works again,
// once per change, and once when a new Edge version runs its first check, so every deploy proves the
// way to the operator works.
//
// The state lives in the registry, so every instance agrees: one mark per failing provider and one mark of
// the last run, in `edge.spent_proofs` (keyed hashes with an expiry, the same form as a spent challenge).
// No other table and no other setting. A failing mark is what the watcher saw, whatever Telegram did with
// the message: the public status follows it. A message Telegram surely did not take is kept owed in a mark
// of its own and said again by the next run that reaches the chat. One run writes its marks in one
// transaction: all of them or none, so a run that fails halfway leaves the change for the next run to see.
// A failing mark lasts a week: a provider that fails all that time is named again once a week.
//
// When the marks cannot be read or written the run answers 503 and the operator hears it, at most once an
// hour per instance, with the providers failing right then.
//
// Calls a day at the default schedule: 144 to each provider, 288 on a day it fails throughout.

import { createHmac } from 'node:crypto'

import type postgres from 'postgres'

import { HttpError, UpstreamError } from './http.ts'
import { connect, type Database } from './postgres.ts'

export const PROBE_TARGETS = ['rpc', 'market', 'swap'] as const
export type ProbeTarget = (typeof PROBE_TARGETS)[number]

/** How long one read may take before it counts as failed; two reads and the pause fit well inside 30 s. */
export const PROBE_TRY_MS = 7_000
/** The pause before a failed read is tried again. */
export const PROBE_RETRY_AFTER_MS = 1_000
/** A failing mark lasts this long; past it a provider still failing is named again. */
export const DOWN_MARK_MS = 7 * 86_400_000
/** The mark of the last run lasts this long: older than that, nobody knows how the providers are. */
export const LAST_RUN_KEEP_MS = 86_400_000
/** One message per version: its mark lasts this long. */
export const VERSION_MARK_MS = 30 * 86_400_000
/** A message still owed to the operator is kept this long, as long as a failing mark. */
export const RETELL_MARK_MS = DOWN_MARK_MS
/** While the marks cannot be read or written, one instance says so at most this often. */
export const STORE_ALERT_EVERY_MS = 3_600_000

/** What can be done with marks that have an expiry. */
export interface ProbeMarkOps {
  /** Sets the mark; true when it was not there (or had expired). */
  add(id: string, expiresAt: number): Promise<boolean>
  /** Takes the mark away; true when it was there. */
  remove(id: string): Promise<boolean>
  /** The marks among `ids` that have not expired, with their expiry (ms since epoch). */
  read(ids: readonly string[]): Promise<Map<string, number>>
}

/** Marks with an expiry, shared by every instance. */
export interface ProbeMarks extends ProbeMarkOps {
  readonly kind: 'memory' | 'postgres'
  /** Runs `work` so that every change it makes is kept, or none is when it throws. */
  transaction<T>(work: (marks: ProbeMarkOps) => Promise<T>): Promise<T>
  /** Ends the connection (tests). */
  close?(): Promise<void>
}

export class MemoryProbeMarks implements ProbeMarks {
  readonly kind = 'memory'
  private readonly marks = new Map<string, number>()
  private readonly now: () => number

  constructor(now: () => number = Date.now) {
    this.now = now
  }

  async add(id: string, expiresAt: number): Promise<boolean> {
    const current = this.marks.get(id)
    if (current !== undefined && current > this.now()) return false
    this.marks.set(id, expiresAt)
    return true
  }

  async remove(id: string): Promise<boolean> {
    return this.marks.delete(id)
  }

  async read(ids: readonly string[]): Promise<Map<string, number>> {
    const found = new Map<string, number>()
    for (const id of ids) {
      const expiresAt = this.marks.get(id)
      if (expiresAt !== undefined && expiresAt > this.now()) found.set(id, expiresAt)
    }
    return found
  }

  /** Each change made inside is undone, last first, when `work` throws. */
  async transaction<T>(work: (marks: ProbeMarkOps) => Promise<T>): Promise<T> {
    const undo: (() => void)[] = []
    const restore = (id: string, before: number | undefined) => () => {
      if (before === undefined) this.marks.delete(id)
      else this.marks.set(id, before)
    }
    const ops: ProbeMarkOps = {
      add: async (id, expiresAt) => {
        const before = this.marks.get(id)
        const added = await this.add(id, expiresAt)
        if (added) undo.push(restore(id, before))
        return added
      },
      remove: async (id) => {
        const before = this.marks.get(id)
        const removed = await this.remove(id)
        if (removed) undo.push(restore(id, before))
        return removed
      },
      read: (ids) => this.read(ids),
    }
    try {
      return await work(ops)
    } catch (error) {
      for (const step of undo.reverse()) step()
      throw error
    }
  }
}

/** The mark statements on one connection or inside one transaction. */
function postgresMarkOps(sql: postgres.Sql | postgres.TransactionSql, now: () => number): ProbeMarkOps {
  return {
    async add(id, expiresAt) {
      await sql`delete from edge.spent_proofs where id = ${id} and expires_at <= ${new Date(now())}`
      const rows = await sql`
        insert into edge.spent_proofs (id, expires_at) values (${id}, ${new Date(expiresAt)})
        on conflict do nothing returning id`
      return rows.length > 0
    },
    async remove(id) {
      const rows = await sql`delete from edge.spent_proofs where id = ${id} returning id`
      return rows.length > 0
    },
    async read(ids) {
      if (ids.length === 0) return new Map()
      const rows = await sql<{ id: string; expires_at: Date }[]>`
        select id, expires_at from edge.spent_proofs where id in ${sql(ids)} and expires_at > ${new Date(now())}`
      return new Map(rows.map((row) => [row.id, row.expires_at.getTime()]))
    },
  }
}

/** The marks in `edge.spent_proofs`; Edge's role may already read, add and delete rows there. */
export function createPostgresProbeMarks(database: Database | string, now: () => number = Date.now): ProbeMarks {
  const sql = connect(database)
  return {
    kind: 'postgres',
    ...postgresMarkOps(sql, now),
    async transaction(work) {
      return (await sql.begin((tx) => work(postgresMarkOps(tx, now)))) as Awaited<ReturnType<typeof work>>
    },
    close: () => sql.end({ timeout: 5 }),
  }
}

/** The ids of the watcher's marks: keyed hashes, so nobody can make or guess one. */
export function probeMarkIds(secret: Buffer, version: string) {
  const id = (name: string) => createHmac('sha256', secret).update(`edge-probe-v1.${name}`).digest('hex')
  const perTarget = <T>(make: (target: ProbeTarget) => T) =>
    Object.fromEntries(PROBE_TARGETS.map((target) => [target, make(target)])) as Record<ProbeTarget, T>
  return {
    down: perTarget((target) => id(`down.${target}`)),
    /** A message about a provider still owed to the operator: it started failing, or works again. */
    retell: perTarget((target) => ({ failing: id(`retell.${target}.failing`), ok: id(`retell.${target}.ok`) })),
    lastRun: id('last-run'),
    started: id(`started.${version}`),
  }
}

export type ProbeMarkIds = ReturnType<typeof probeMarkIds>

/** One provider's read: whether it worked, how long the last try took, and why it failed. */
export interface ProbeCheck {
  ok: boolean
  /** `off`: the provider is not set up on this Edge, so it is not read. */
  skipped?: true
  tries: number
  ms: number
  /** `ok`, `off`, `http_<status>`, `no_answer`, `timeout`, `unreadable` or an Edge error code. */
  detail: string
}

/** A provider that started failing, or works again. */
export interface ProbeChange {
  target: ProbeTarget
  to: 'failing' | 'ok'
}

export interface ProbeResult {
  checkedAt: string
  checks: Record<ProbeTarget, ProbeCheck>
  failing: ProbeTarget[]
  /** What this run saw change. */
  changed: ProbeChange[]
  /** What its message tells: this run's changes and any message an earlier run still owed. */
  told: ProbeChange[]
  /** Whether this was the first run of this version. */
  first: boolean
  /** The operator's message: none needed, the bot not set up, or what became of it. */
  alert: 'none' | 'off' | 'sent' | 'unsure' | 'not_sent'
  /** `unavailable`: the marks could not be read or written; the run answers 503. */
  state: 'memory' | 'postgres' | 'unavailable'
}

/** When this instance last told the operator that the marks cannot be reached. */
export interface ProbeStoreAlerts {
  lastAt: number | null
}

/** What reads each provider: resolves when it works, throws when it does not; null when it is not set up. */
export type ProbeReads = Record<ProbeTarget, (() => Promise<void>) | null>

export interface ProbeDeps {
  reads: ProbeReads
  marks: ProbeMarks
  ids: ProbeMarkIds
  version: string
  now: () => number
  /** Sends one text to the operator; null when the bot is not set up. */
  send: ((text: string) => Promise<'sent' | 'unsure' | 'not_sent'>) | null
  log: (line: string) => void
  /** Kept by the instance across runs, so a store outage is told at most hourly; fresh when left out. */
  storeAlerts?: ProbeStoreAlerts
  /** For tests: how to wait (the pause before the second try). */
  sleep?: (ms: number) => Promise<void>
}

class ProbeTimeout extends Error {}

function detailOf(error: unknown): string {
  if (error instanceof ProbeTimeout) return 'timeout'
  if (error instanceof UpstreamError) return error.upstreamStatus === 0 ? 'no_answer' : `http_${error.upstreamStatus}`
  if (error instanceof HttpError) return error.code
  return 'unreadable'
}

async function withLimit(read: () => Promise<void>, ms: number): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    await Promise.race([
      read(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new ProbeTimeout()), ms)
      }),
    ])
  } finally {
    clearTimeout(timer)
  }
}

async function check(
  read: (() => Promise<void>) | null,
  now: () => number,
  sleep: (ms: number) => Promise<void>,
): Promise<ProbeCheck> {
  if (read === null) return { ok: true, skipped: true, tries: 0, ms: 0, detail: 'off' }
  let detail = 'unreadable'
  let ms = 0
  for (let tries = 1; tries <= 2; tries += 1) {
    if (tries === 2) await sleep(PROBE_RETRY_AFTER_MS)
    const started = now()
    try {
      await withLimit(read, PROBE_TRY_MS)
      return { ok: true, tries, ms: now() - started, detail: 'ok' }
    } catch (error) {
      ms = now() - started
      detail = detailOf(error)
    }
  }
  return { ok: false, tries: 2, ms, detail }
}

const LABEL: Record<ProbeTarget, string> = {
  rpc: 'Solana mainnet (Helius)',
  market: 'Ринкові дані (CoinGecko)',
  swap: 'Обмін і акції (DFlow)',
}

/** The failure in plain words for the operator. */
function reasonOf(detail: string): string {
  if (detail === 'http_429' || detail === 'http_402') return 'відмовляє: ліміт запитів або кредити вичерпано'
  if (detail === 'http_401' || detail === 'http_403') return 'відмовляє ключу'
  if (detail === 'timeout') return 'не відповідає вчасно'
  if (detail === 'no_answer' || detail === 'upstream_timeout') return 'не відповідає'
  if (/^http_5\d\d$/.test(detail)) return 'збій на боці постачальника'
  return 'відповідає без потрібних даних'
}

function stamp(ms: number): string {
  const time = new Date(ms).toISOString()
  return `${time.slice(8, 10)}.${time.slice(5, 7)} ${time.slice(11, 16)} UTC`
}

/** The operator's message for this run, or null when there is nothing to say. */
export function probeMessage(
  result: Pick<ProbeResult, 'checks' | 'told' | 'first'>,
  version: string,
  at: number,
): string | null {
  const read = PROBE_TARGETS.filter((target) => !result.checks[target].skipped)
  const line = (target: ProbeTarget) => {
    const checked = result.checks[target]
    return checked.ok ? `✅ ${LABEL[target]}` : `⚠️ ${LABEL[target]} — ${reasonOf(checked.detail)}`
  }
  if (result.first) {
    return [`Lunko Edge ${version}: сторож перевіряє постачальників.`, ...read.map(line), stamp(at)].join('\n')
  }
  if (result.told.length === 0) return null
  const lines = result.told.map(({ target, to }) =>
    to === 'failing'
      ? `⚠️ ${LABEL[target]} не працює: ${reasonOf(result.checks[target].detail)}.`
      : `✅ ${LABEL[target]} знову працює.`,
  )
  return [`Lunko Edge ${version} · сторож`, ...lines, stamp(at)].join('\n')
}

/** The operator's message when the marks cannot be reached: that, and the providers failing right now. */
export function storeMessage(
  result: Pick<ProbeResult, 'checks' | 'changed'>,
  version: string,
  at: number,
): string {
  const failing = PROBE_TARGETS.filter((target) => !result.checks[target].ok).map(
    (target) => `⚠️ ${LABEL[target]} — ${reasonOf(result.checks[target].detail)}`,
  )
  const back = result.changed.filter(({ to }) => to === 'ok').map(({ target }) => `✅ ${LABEL[target]} знову працює.`)
  return [
    `Lunko Edge ${version} · сторож`,
    '⚠️ Сторож не може прочитати чи записати свій стан у базі реєстру: зміни постачальників не записуються.',
    ...failing,
    ...back,
    stamp(at),
  ].join('\n')
}

const opposite = (to: ProbeChange['to']): ProbeChange['to'] => (to === 'failing' ? 'ok' : 'failing')

/** One run: read every provider, note what changed, tell the operator. Never throws for a provider. */
export async function runProbe(deps: ProbeDeps): Promise<ProbeResult> {
  const { marks, ids, now } = deps
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)))
  const storeAlerts = deps.storeAlerts ?? { lastAt: null }
  const at = now()
  const results = await Promise.all(PROBE_TARGETS.map((target) => check(deps.reads[target], now, sleep)))
  const checks = Object.fromEntries(PROBE_TARGETS.map((target, index) => [target, results[index]])) as Record<
    ProbeTarget,
    ProbeCheck
  >
  const failing = PROBE_TARGETS.filter((target) => !checks[target].ok)
  const read = PROBE_TARGETS.filter((target) => !checks[target].skipped)
  const seen = (target: ProbeTarget): ProbeChange['to'] => (checks[target].ok ? 'ok' : 'failing')
  const changed: ProbeChange[] = []
  let told: ProbeChange[] = []
  let first = false
  let state: ProbeResult['state'] = marks.kind
  try {
    // One transaction: a run that fails halfway records nothing, and the next run sees the same change.
    await marks.transaction(async (tx) => {
      changed.length = 0
      for (const target of read) {
        const to = seen(target)
        const moved = to === 'failing' ? await tx.add(ids.down[target], at + DOWN_MARK_MS) : await tx.remove(ids.down[target])
        if (!moved) continue
        changed.push({ target, to })
        // A message still owed the other way is overtaken by this one.
        await tx.remove(ids.retell[target][opposite(to)])
      }
      const owed = await tx.read(read.flatMap((target) => [ids.retell[target].failing, ids.retell[target].ok]))
      told = read.flatMap((target): ProbeChange[] => {
        const to = seen(target)
        const fresh = changed.some((change) => change.target === target)
        return fresh || owed.has(ids.retell[target][to]) ? [{ target, to }] : []
      })
      await tx.remove(ids.lastRun)
      await tx.add(ids.lastRun, at + LAST_RUN_KEEP_MS)
      first = await tx.add(ids.started, at + VERSION_MARK_MS)
    })
  } catch (error) {
    state = 'unavailable'
    first = false
    deps.log(`probe marks failed ${error instanceof Error ? error.name : 'unknown'}`)
  }

  let alert: ProbeResult['alert'] = 'none'
  const deliver = async (text: string) =>
    deps.send === null ? ('off' as const) : await deps.send(text).catch(() => 'not_sent' as const)

  if (state === 'unavailable') {
    // Changes seen before the marks failed are told now: a repeat next run costs less than a miss.
    told = [...changed]
    const due = storeAlerts.lastAt === null || at - storeAlerts.lastAt >= STORE_ALERT_EVERY_MS
    if (changed.length > 0 || due) {
      alert = await deliver(storeMessage({ checks, changed }, deps.version, at))
      if (alert === 'sent' || alert === 'unsure') storeAlerts.lastAt = at
    }
  } else {
    const message = probeMessage({ checks, told, first }, deps.version, at)
    if (message !== null) alert = await deliver(message)
    try {
      if (alert === 'not_sent') {
        // Telegram surely did not take it: it stays owed, and the start is said again.
        for (const { target, to } of told) await marks.add(ids.retell[target][to], at + RETELL_MARK_MS)
        if (first) await marks.remove(ids.started)
      } else {
        // Told, or no bot to tell: nothing is owed any more.
        for (const { target, to } of told) await marks.remove(ids.retell[target][to])
      }
    } catch (error) {
      deps.log(`probe retell marks failed ${error instanceof Error ? error.name : 'unknown'}`)
    }
  }
  const summary = PROBE_TARGETS.map((target) => `${target}=${checks[target].detail}`).join(' ')
  deps.log(`probe ${summary} changed=${changed.length} first=${first ? 1 : 0} alert=${alert} state=${state}`)
  return { checkedAt: new Date(at).toISOString(), checks, failing, changed, told, first, alert, state }
}

/** What the marks say: the providers failing now and since when, and the last run. */
export interface ProbeStatus {
  /** `unknown`: no run in the past day. */
  status: 'ok' | 'failing' | 'unknown'
  checkedAt: string | null
  failing: { target: ProbeTarget; since: string }[]
}

export async function readProbeStatus(marks: ProbeMarks, ids: ProbeMarkIds): Promise<ProbeStatus> {
  const found = await marks.read([ids.lastRun, ...PROBE_TARGETS.map((target) => ids.down[target])])
  const lastRun = found.get(ids.lastRun)
  const failing = PROBE_TARGETS.flatMap((target) => {
    const expiresAt = found.get(ids.down[target])
    return expiresAt === undefined ? [] : [{ target, since: new Date(expiresAt - DOWN_MARK_MS).toISOString() }]
  })
  const checkedAt = lastRun === undefined ? null : new Date(lastRun - LAST_RUN_KEEP_MS).toISOString()
  return { status: checkedAt === null ? 'unknown' : failing.length > 0 ? 'failing' : 'ok', checkedAt, failing }
}
