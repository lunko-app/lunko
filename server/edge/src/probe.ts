// The watcher. The scheduler calls `GET /cron/probe` with the cron secret (every ten minutes by default,
// scripts/build-vercel.mjs), and Edge makes one cheap read of each provider the app depends on:
//
//   rpc     the Solana mainnet RPC through Edge's own RPC path: `getSlot`, which only the provider
//           answers (the public endpoint stands in for light reads only, src/rpc.ts);
//   market  one SOL price from CoinGecko, past the cache; when a person's market read had a good answer
//           from CoinGecko in the past ten minutes, that answer is the check and no call is made
//           (src/coingecko.ts, `probe`);
//   swap    one DFlow quote of 0.01 SOL to USDC without a wallet: no transaction is built, nothing placed;
//           with the production key also the stock list, from Edge's copy while it is under an hour old.
//           In production, swaps switched off (no key) count as failing (src/app.ts).
//
// A read that fails is tried once more a second later; only two failures in a row count. A provider fails
// from its first failed run and works again after two good runs in a row, so one that fails every other
// run is not told on every run. The operator's bot (the feedback bot, src/feedback.ts) says when a
// provider starts failing and when it works again, once per change, and once when a new Edge version runs
// its first check, so every deploy proves the way to the operator works.
//
// The state lives in the registry, so every instance agrees: one mark per failing provider, one per
// provider on its first good run after failing, and one of the last run, in `edge.spent_proofs` (keyed
// hashes with an expiry, the same form as a spent challenge). No other table and no other setting. A
// failing mark is what the watcher saw, whatever Telegram did with the message: the public status follows
// it. Every message is written down as owed in the same transaction that records its change, and crossed
// out only once Telegram took it. A run cut off after its transaction and a refused message leave it
// owed, and the next run says it again; an unsure answer (Telegram may have taken it) is said once more,
// then counted as told. A fault costs at most a repeated message, never a lost one. A run says an owed
// message only once the run that wrote it is surely over (it was written more than 30 s before, the
// longest a run may last), and claims it in its own transaction first, so of two overlapping runs only
// one says it. A provider that fails a whole week is named again and its mark renewed, so the mark
// never lapses while the watcher runs; one that lapsed anyway (no run for a day) still needs two good
// runs before it is said to work. A provider switched off on this Edge loses its marks without a message.
//
// One run fits the function's 30 s: each read 6 s, a pause and a second try (13 s at most); the marks
// 5 s, connecting included; the message 8 s; crossing it out 2 s. When the marks cannot be read or
// written in time the run answers 503 and the operator hears it, at most once an hour per instance, with
// the providers failing right then.
//
// Calls a day at the default schedule: at most 144 to each provider, 288 on a day it fails throughout;
// fewer to CoinGecko while people read prices.

import { createHmac } from 'node:crypto'

import type postgres from 'postgres'

import { HttpError, UpstreamError } from './http.ts'
import { connect, type Database } from './postgres.ts'
import { MAX_DURATION_SECONDS } from './vercel-config.ts'

export const PROBE_TARGETS = ['rpc', 'market', 'swap'] as const
export type ProbeTarget = (typeof PROBE_TARGETS)[number]

/** How long one read may take before it counts as failed. */
export const PROBE_TRY_MS = 6_000
/** The pause before a failed read is tried again. */
export const PROBE_RETRY_AFTER_MS = 1_000
/** How long the run's marks may take, connecting included, before they count as unavailable. */
export const PROBE_MARKS_MS = 5_000
/** How long the run waits for Telegram; past it the answer is unsure and the message stays owed. */
export const PROBE_SEND_MS = 8_000
/** How long crossing out what was told may take; past it the message stays owed and is said again. */
export const PROBE_CLEAR_MS = 2_000
/** The longest one run may last: the function's limit on Vercel (src/vercel-config.ts). */
export const PROBE_RUN_MS = MAX_DURATION_SECONDS * 1000
/** A provider failing this long is named again, and its failing mark renewed. */
export const DOWN_REMIND_MS = 7 * 86_400_000
/** A failing mark lasts this long: a day past the reminder, so a run renews it before it lapses. */
export const DOWN_MARK_MS = DOWN_REMIND_MS + 86_400_000
/** The mark of the last run lasts this long: older than that, nobody knows how the providers are. */
export const LAST_RUN_KEEP_MS = 86_400_000
/** A first good run after failing is remembered this long: the second must come within it. */
export const RECOVERING_MARK_MS = LAST_RUN_KEEP_MS
/** One message per version: its mark lasts this long. */
export const VERSION_MARK_MS = 30 * 86_400_000
/** A message still owed to the operator is kept this long, as long as a failing mark. */
export const RETELL_MARK_MS = DOWN_MARK_MS
/** While the marks cannot be read or written, one instance says so at most this often. */
export const STORE_ALERT_EVERY_MS = 3_600_000

/** How long each step of a run may take (tests make them short). */
export interface ProbeBudget {
  tryMs: number
  marksMs: number
  sendMs: number
  clearMs: number
}

export const PROBE_BUDGET: ProbeBudget = {
  tryMs: PROBE_TRY_MS,
  marksMs: PROBE_MARKS_MS,
  sendMs: PROBE_SEND_MS,
  clearMs: PROBE_CLEAR_MS,
}

/** The longest a run takes with every step at its limit: two tries and the pause, the marks, the message, the crossing out. */
export function probeWorstCaseMs(budget: ProbeBudget = PROBE_BUDGET): number {
  return 2 * budget.tryMs + PROBE_RETRY_AFTER_MS + budget.marksMs + budget.sendMs + budget.clearMs
}

/** What can be done with marks that have an expiry. */
export interface ProbeMarkOps {
  /** Sets the mark; true when it was not there (or had expired). */
  add(id: string, expiresAt: number): Promise<boolean>
  /**
   * Takes the mark away; true when it was there. `only`: only while it still has that expiry, so of two
   * runs that read the same mark one takes it, even one that starts after the other kept a new one under
   * the same id; `lapsed`: only once it has expired.
   */
  remove(id: string, only?: number | 'lapsed'): Promise<boolean>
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

  async remove(id: string, only?: number | 'lapsed'): Promise<boolean> {
    const current = this.marks.get(id)
    if (current === undefined) return false
    if (only === 'lapsed' ? current > this.now() : only !== undefined && current !== only) return false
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
      remove: async (id, only) => {
        const before = this.marks.get(id)
        const removed = await this.remove(id, only)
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
    async remove(id, only) {
      const rows =
        only === undefined
          ? await sql`delete from edge.spent_proofs where id = ${id} returning id`
          : only === 'lapsed'
            ? await sql`delete from edge.spent_proofs where id = ${id} and expires_at <= ${new Date(now())} returning id`
            : await sql`delete from edge.spent_proofs where id = ${id} and expires_at = ${new Date(only)} returning id`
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

/** Connecting for the marks gives up sooner than the stores do, so a run without its database still fits. */
export const PROBE_CONNECT_TIMEOUT_SECONDS = 4

/** The marks in `edge.spent_proofs`; Edge's role may already read, add and delete rows there. */
export function createPostgresProbeMarks(database: Database | string, now: () => number = Date.now): ProbeMarks {
  const sql = connect(database, { connectTimeoutSeconds: PROBE_CONNECT_TIMEOUT_SECONDS })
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
    /** A provider's first good run after failing: the next good run says it works again. */
    recovering: perTarget((target) => id(`recovering.${target}`)),
    /** A message about a provider still owed to the operator: it started failing, or works again. */
    retell: perTarget((target) => ({ failing: id(`retell.${target}.failing`), ok: id(`retell.${target}.ok`) })),
    /** An owed message whose sending got an unsure answer once: the next unsure answer counts it as told. */
    retried: perTarget((target) => ({ failing: id(`retried.${target}.failing`), ok: id(`retried.${target}.ok`) })),
    lastRun: id('last-run'),
    started: id(`started.${version}`),
    /** The version's first message, still owed to the operator. */
    startOwed: id(`retell.started.${version}`),
    /** The version's first message got an unsure answer once. */
    startRetried: id(`retried.started.${version}`),
  }
}

export type ProbeMarkIds = ReturnType<typeof probeMarkIds>

/** One provider's read: whether it worked, how long the last try took, and why it failed. */
export interface ProbeCheck {
  ok: boolean
  /** `off`: the provider is not set up on this Edge, so it is not read. */
  skipped?: true
  /** The calls made to the provider (none when a person's recent answer stood in for it). */
  tries: number
  ms: number
  /**
   * `ok`, `seen` (a person's good answer in the past minutes was the check), `off`, `http_<status>`,
   * `no_answer`, `timeout`, `unreadable` or an Edge error code.
   */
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
  /** The providers failing as the marks now say (without the marks: as this run saw them). */
  failing: ProbeTarget[]
  /** Failing providers that answered this run: one more good run and they work again. */
  recovering: ProbeTarget[]
  /** What this run saw change. */
  changed: ProbeChange[]
  /** What its message tells: this run's changes and any message an earlier run still owed. */
  told: ProbeChange[]
  /** Whether its message is the version's first (this run is the first, or an earlier one still owed it). */
  first: boolean
  /** The operator's message: none needed, the bot not set up, or what became of it. */
  alert: 'none' | 'off' | 'sent' | 'unsure' | 'not_sent'
  /** `unavailable`: the marks could not be read or written in time; the run answers 503. */
  state: 'memory' | 'postgres' | 'unavailable'
}

/** When this instance last told the operator that the marks cannot be reached. */
export interface ProbeStoreAlerts {
  lastAt: number | null
  /** The last message got an unsure answer: the next one is the last try, told or not. */
  unsure?: boolean
}

/**
 * What reads each provider: resolves when it works (with `seen` when a person's recent good answer
 * stands in for a call), throws when it does not; null when it is not set up.
 */
export type ProbeReads = Record<ProbeTarget, (() => Promise<void | 'seen'>) | null>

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
  /** For tests: shorter limits for the steps of a run. */
  budget?: Partial<ProbeBudget>
}

class ProbeTimeout extends Error {}

function detailOf(error: unknown): string {
  if (error instanceof ProbeTimeout) return 'timeout'
  if (error instanceof UpstreamError) return error.upstreamStatus === 0 ? 'no_answer' : `http_${error.upstreamStatus}`
  if (error instanceof HttpError) return error.code
  return 'unreadable'
}

/** `work`, or a ProbeTimeout once `ms` have passed (the work itself goes on unwatched). */
async function withDeadline<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      work,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new ProbeTimeout()), ms)
      }),
    ])
  } finally {
    clearTimeout(timer)
  }
}

async function check(
  read: (() => Promise<void | 'seen'>) | null,
  now: () => number,
  sleep: (ms: number) => Promise<void>,
  tryMs: number,
): Promise<ProbeCheck> {
  if (read === null) return { ok: true, skipped: true, tries: 0, ms: 0, detail: 'off' }
  let detail = 'unreadable'
  let ms = 0
  for (let tries = 1; tries <= 2; tries += 1) {
    if (tries === 2) await sleep(PROBE_RETRY_AFTER_MS)
    const started = now()
    try {
      const answer = await withDeadline(read(), tryMs)
      if (answer === 'seen') return { ok: true, tries: tries - 1, ms: 0, detail: 'seen' }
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
  if (detail === 'stock_list_unreadable') return 'не дає списку акцій'
  if (detail === 'not_configured') return 'вимкнено: на цьому Edge немає ключа'
  return 'відповідає без потрібних даних'
}

function stamp(ms: number): string {
  const time = new Date(ms).toISOString()
  return `${time.slice(8, 10)}.${time.slice(5, 7)} ${time.slice(11, 16)} UTC`
}

/** The operator's message for this run, or null when there is nothing to say. */
export function probeMessage(
  result: Pick<ProbeResult, 'checks' | 'told' | 'first' | 'recovering'>,
  version: string,
  at: number,
): string | null {
  const read = PROBE_TARGETS.filter((target) => !result.checks[target].skipped)
  const line = (target: ProbeTarget) => {
    const checked = result.checks[target]
    if (!checked.ok) return `⚠️ ${LABEL[target]} — ${reasonOf(checked.detail)}`
    return result.recovering.includes(target)
      ? `⏳ ${LABEL[target]} — знову відповідає, чекаю другої перевірки`
      : `✅ ${LABEL[target]}`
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
export function storeMessage(result: Pick<ProbeResult, 'checks' | 'changed'>, version: string, at: number): string {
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

/** What one run's transaction recorded. */
interface Recorded {
  status: Record<ProbeTarget, ProbeChange['to']>
  told: ProbeChange[]
  first: boolean
  /** Of what is told, the messages an earlier try already got an unsure answer for. */
  retried: ProbeChange[]
  /** Whether the version's first message already got an unsure answer once. */
  firstRetried: boolean
}

/**
 * The marks of one run, in its one transaction: what each provider's status is now, what changed (pushed
 * to `changed` as it is seen, so a run whose marks fail can still tell it), what is owed to the operator
 * and claimed by this run to say, and the last run. The marks are taken in one order (per provider, then
 * the messages per provider, then the run's own), so two overlapping runs wait for each other, never
 * lock each other out.
 */
async function recordRun(
  tx: ProbeMarkOps,
  ids: ProbeMarkIds,
  checks: Record<ProbeTarget, ProbeCheck>,
  at: number,
  changed: ProbeChange[],
): Promise<Recorded> {
  /** A mark written at least a whole run ago belongs to a run that is surely over. */
  const settled = (expiresAt: number | undefined, lasts: number) =>
    expiresAt !== undefined && expiresAt - lasts <= at - PROBE_RUN_MS
  const messageIds = (target: ProbeTarget) => [
    ids.retell[target].failing,
    ids.retell[target].ok,
    ids.retried[target].failing,
    ids.retried[target].ok,
  ]
  const live = await tx.read([
    ...PROBE_TARGETS.flatMap((target) => [ids.down[target], ids.recovering[target], ...messageIds(target)]),
    ids.started,
    ids.startOwed,
    ids.startRetried,
  ])
  const status = {} as Recorded['status']
  for (const target of PROBE_TARGETS) {
    const check = checks[target]
    if (check.skipped) {
      // Switched off on this Edge: not watched, so its marks go, and nothing is said.
      for (const id of [ids.down[target], ids.recovering[target], ...messageIds(target)]) await tx.remove(id)
      status[target] = 'ok'
    } else if (!check.ok) {
      if (live.has(ids.recovering[target])) await tx.remove(ids.recovering[target])
      const down = live.get(ids.down[target])
      if (down === undefined) {
        // A new failure is a change; the add is taken by one run only.
        if (await tx.add(ids.down[target], at + DOWN_MARK_MS)) changed.push({ target, to: 'failing' })
      } else if (down - DOWN_MARK_MS <= at - DOWN_REMIND_MS && (await tx.remove(ids.down[target], down))) {
        // Failing a whole week: named again, and its mark renewed a day before it would lapse.
        await tx.add(ids.down[target], at + DOWN_MARK_MS)
        changed.push({ target, to: 'failing' })
      }
      status[target] = 'failing'
    } else {
      // Failing until now: its mark says so, or the mark lapsed with no run to renew it (none for a whole
      // day) and is taken away here. Either way a failure the operator heard of: it ends after two good runs.
      const down = live.get(ids.down[target])
      const lapsed = down === undefined && (await tx.remove(ids.down[target], 'lapsed'))
      if (down === undefined && !lapsed) {
        if (live.has(ids.recovering[target])) await tx.remove(ids.recovering[target])
        status[target] = 'ok'
      } else if (settled(live.get(ids.recovering[target]), RECOVERING_MARK_MS)) {
        // The second good run in a row: it works again.
        await tx.remove(ids.recovering[target])
        if (lapsed || (await tx.remove(ids.down[target], down))) changed.push({ target, to: 'ok' })
        status[target] = 'ok'
      } else {
        // The first good run after failing: it stays failing until the next run answers too.
        if (lapsed) await tx.add(ids.down[target], at + DOWN_MARK_MS)
        if (!live.has(ids.recovering[target])) await tx.add(ids.recovering[target], at + RECOVERING_MARK_MS)
        status[target] = 'failing'
      }
    }
  }
  const told: ProbeChange[] = []
  const retried: ProbeChange[] = []
  for (const target of PROBE_TARGETS) {
    if (checks[target].skipped) continue
    const to = status[target]
    const owed = ids.retell[target][to]
    if (changed.some((change) => change.target === target)) {
      // A change is owed to the operator from this moment, as a new message: one still owed the other way
      // is overtaken, and an unsure answer to an earlier one is forgotten.
      for (const id of messageIds(target)) if (live.has(id)) await tx.remove(id)
      await tx.add(owed, at + RETELL_MARK_MS)
      told.push({ target, to })
    } else if (to === 'failing' && checks[target].ok) {
      // On its first good run a provider is neither surely failing nor back: what it is owed waits a run.
    } else if (settled(live.get(owed), RETELL_MARK_MS) && (await tx.remove(owed, live.get(owed)))) {
      // Owed by a run that is surely over, and claimed: written again as this run's, so of two
      // overlapping runs only the one whose remove took it says it.
      await tx.add(owed, at + RETELL_MARK_MS)
      told.push({ target, to })
      if (live.has(ids.retried[target][to])) retried.push({ target, to })
    }
  }
  // No UPDATE on the table: the last run is taken away and set again, which nobody sees in between.
  await tx.remove(ids.lastRun)
  await tx.add(ids.lastRun, at + LAST_RUN_KEEP_MS)
  let first = false
  let firstRetried = false
  if (!live.has(ids.started) && (await tx.add(ids.started, at + VERSION_MARK_MS))) {
    if (live.has(ids.startRetried)) await tx.remove(ids.startRetried)
    await tx.add(ids.startOwed, at + RETELL_MARK_MS)
    first = true
  } else if (
    settled(live.get(ids.startOwed), RETELL_MARK_MS) &&
    (await tx.remove(ids.startOwed, live.get(ids.startOwed)))
  ) {
    // The version's first message still owed: claimed like any other.
    await tx.add(ids.startOwed, at + RETELL_MARK_MS)
    first = true
    firstRetried = live.has(ids.startRetried)
  }
  return { status, told, first, retried, firstRetried }
}

/** One run: read every provider, note what changed, tell the operator. Never throws for a provider. */
export async function runProbe(deps: ProbeDeps): Promise<ProbeResult> {
  const { marks, ids, now } = deps
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)))
  const budget: ProbeBudget = { ...PROBE_BUDGET, ...deps.budget }
  const storeAlerts = deps.storeAlerts ?? { lastAt: null }
  const at = now()
  const results = await Promise.all(PROBE_TARGETS.map((target) => check(deps.reads[target], now, sleep, budget.tryMs)))
  const checks = Object.fromEntries(PROBE_TARGETS.map((target, index) => [target, results[index]])) as Record<
    ProbeTarget,
    ProbeCheck
  >
  const seenChanges: ProbeChange[] = []
  let recorded: Recorded | null = null
  let changed: ProbeChange[] = []
  try {
    // One transaction: a run that fails halfway records nothing, and the next run sees the same change.
    // Past its limit the run goes on without it: should it commit after all, what it wrote is owed and
    // said by a later run, at worst once more.
    recorded = await withDeadline(
      marks.transaction((tx) => recordRun(tx, ids, checks, at, seenChanges)),
      budget.marksMs,
    )
    changed = [...seenChanges]
  } catch (error) {
    changed = [...seenChanges]
    deps.log(
      `probe marks failed ${error instanceof ProbeTimeout ? 'timeout' : error instanceof Error ? error.name : 'unknown'}`,
    )
  }
  const state: ProbeResult['state'] = recorded === null ? 'unavailable' : marks.kind

  let alert: ProbeResult['alert'] = 'none'
  const deliver = async (text: string): Promise<ProbeResult['alert']> => {
    if (deps.send === null) return 'off'
    try {
      return await withDeadline(deps.send(text), budget.sendMs)
    } catch (error) {
      // Past the limit Telegram may still have taken it.
      return error instanceof ProbeTimeout ? 'unsure' : 'not_sent'
    }
  }

  let told: ProbeChange[]
  let first = false
  let failing: ProbeTarget[]
  let recovering: ProbeTarget[] = []
  if (recorded === null) {
    // Changes seen before the marks failed are told now: a repeat next run costs less than a miss.
    told = changed
    failing = PROBE_TARGETS.filter((target) => !checks[target].ok)
    const due = storeAlerts.lastAt === null || at - storeAlerts.lastAt >= STORE_ALERT_EVERY_MS
    if (changed.length > 0 || due) {
      alert = await deliver(storeMessage({ checks, changed }, deps.version, at))
      // Refused: said again on the next run. Unsure (Telegram may have taken it): said once more, then
      // counted as told.
      if (alert === 'sent' || (alert === 'unsure' && storeAlerts.unsure === true)) {
        storeAlerts.lastAt = at
        storeAlerts.unsure = false
      } else if (alert === 'unsure') {
        storeAlerts.unsure = true
      }
    }
  } else {
    const status = recorded.status
    told = recorded.told
    first = recorded.first
    failing = PROBE_TARGETS.filter((target) => status[target] === 'failing')
    recovering = failing.filter((target) => checks[target].ok)
    const message = probeMessage({ checks, told, first, recovering }, deps.version, at)
    if (message !== null) alert = await deliver(message)
    // Told, or no bot to tell: crossed out only now, so a run cut off before this point leaves them owed.
    // Refused: they stay owed and the next run says them again. Unsure (Telegram may have taken it): said
    // once more by a later run, and crossed out after that try whatever its answer.
    const { retried, firstRetried } = recorded
    const owed = [
      ...told.map(({ target, to }) => ({
        retell: ids.retell[target][to],
        retried: ids.retried[target][to],
        again: retried.some((one) => one.target === target && one.to === to),
      })),
      ...(first ? [{ retell: ids.startOwed, retried: ids.startRetried, again: firstRetried }] : []),
    ]
    const over = (again: boolean) => alert === 'sent' || alert === 'off' || (alert === 'unsure' && again)
    const done = owed
      .filter((one) => over(one.again))
      .flatMap((one) => (one.again ? [one.retell, one.retried] : [one.retell]))
    const retry = alert === 'unsure' ? owed.filter((one) => !one.again).map((one) => one.retried) : []
    if (done.length + retry.length > 0) {
      try {
        await withDeadline(
          (async () => {
            for (const id of retry) await marks.add(id, at + RETELL_MARK_MS)
            for (const id of done) await marks.remove(id)
          })(),
          budget.clearMs,
        )
      } catch (error) {
        deps.log(
          `probe retell marks failed ${error instanceof ProbeTimeout ? 'timeout' : error instanceof Error ? error.name : 'unknown'}`,
        )
      }
    }
  }
  const summary = PROBE_TARGETS.map((target) => `${target}=${checks[target].detail}`).join(' ')
  deps.log(`probe ${summary} changed=${changed.length} first=${first ? 1 : 0} alert=${alert} state=${state}`)
  return { checkedAt: new Date(at).toISOString(), checks, failing, recovering, changed, told, first, alert, state }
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
