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
// way to the operator works. A message Telegram surely did not take leaves the state as it was, so the
// next run says it again.
//
// The state lives in the registry, so every instance agrees: one mark per failing provider and one mark of
// the last run, in `edge.spent_proofs` (keyed hashes with an expiry, the same form as a spent challenge).
// No other table and no other setting. A failing mark lasts a week: a provider that fails all that time is
// named again once a week.
//
// Calls a day at the default schedule: 144 to each provider, 288 on a day it fails throughout.

import { createHmac } from 'node:crypto'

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

/** Marks with an expiry, shared by every instance. */
export interface ProbeMarks {
  readonly kind: 'memory' | 'postgres'
  /** Sets the mark; true when it was not there (or had expired). */
  add(id: string, expiresAt: number): Promise<boolean>
  /** Takes the mark away; true when it was there. */
  remove(id: string): Promise<boolean>
  /** The marks among `ids` that have not expired, with their expiry (ms since epoch). */
  read(ids: readonly string[]): Promise<Map<string, number>>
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
}

/** The marks in `edge.spent_proofs`; Edge's role may already read, add and delete rows there. */
export function createPostgresProbeMarks(database: Database, now: () => number = Date.now): ProbeMarks {
  const sql = connect(database)
  return {
    kind: 'postgres',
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

/** The ids of the watcher's marks: keyed hashes, so nobody can make or guess one. */
export function probeMarkIds(secret: Buffer, version: string) {
  const id = (name: string) => createHmac('sha256', secret).update(`edge-probe-v1.${name}`).digest('hex')
  return {
    down: Object.fromEntries(PROBE_TARGETS.map((target) => [target, id(`down.${target}`)])) as Record<
      ProbeTarget,
      string
    >,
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

export interface ProbeResult {
  checkedAt: string
  checks: Record<ProbeTarget, ProbeCheck>
  failing: ProbeTarget[]
  changed: { target: ProbeTarget; to: 'failing' | 'ok' }[]
  /** Whether this was the first run of this version. */
  first: boolean
  /** The operator's message: none needed, the bot not set up, or what became of it. */
  alert: 'none' | 'off' | 'sent' | 'unsure' | 'not_sent'
  /** `unavailable`: the marks could not be read or written, so nothing was said. */
  state: 'memory' | 'postgres' | 'unavailable'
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
export function probeMessage(result: Omit<ProbeResult, 'alert' | 'state'>, version: string, at: number): string | null {
  const read = PROBE_TARGETS.filter((target) => !result.checks[target].skipped)
  const line = (target: ProbeTarget) => {
    const checked = result.checks[target]
    return checked.ok ? `✅ ${LABEL[target]}` : `⚠️ ${LABEL[target]} — ${reasonOf(checked.detail)}`
  }
  if (result.first) {
    return [`Lunko Edge ${version}: сторож перевіряє постачальників.`, ...read.map(line), stamp(at)].join('\n')
  }
  if (result.changed.length === 0) return null
  const lines = result.changed.map(({ target, to }) =>
    to === 'failing'
      ? `⚠️ ${LABEL[target]} не працює: ${reasonOf(result.checks[target].detail)}.`
      : `✅ ${LABEL[target]} знову працює.`,
  )
  return [`Lunko Edge ${version} · сторож`, ...lines, stamp(at)].join('\n')
}

/** One run: read every provider, note what changed, tell the operator. Never throws for a provider. */
export async function runProbe(deps: ProbeDeps): Promise<ProbeResult> {
  const { marks, ids, now } = deps
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)))
  const at = now()
  const results = await Promise.all(PROBE_TARGETS.map((target) => check(deps.reads[target], now, sleep)))
  const checks = Object.fromEntries(PROBE_TARGETS.map((target, index) => [target, results[index]])) as Record<
    ProbeTarget,
    ProbeCheck
  >
  const failing = PROBE_TARGETS.filter((target) => !checks[target].ok)
  const changed: ProbeResult['changed'] = []
  let first = false
  let state: ProbeResult['state'] = marks.kind
  try {
    for (const target of PROBE_TARGETS) {
      if (checks[target].skipped) continue
      if (!checks[target].ok) {
        if (await marks.add(ids.down[target], at + DOWN_MARK_MS)) changed.push({ target, to: 'failing' })
      } else if (await marks.remove(ids.down[target])) {
        changed.push({ target, to: 'ok' })
      }
    }
    await marks.remove(ids.lastRun)
    await marks.add(ids.lastRun, at + LAST_RUN_KEEP_MS)
    first = await marks.add(ids.started, at + VERSION_MARK_MS)
  } catch (error) {
    // Without the marks a change cannot be told from a repeat: nothing is said, so nothing floods.
    state = 'unavailable'
    deps.log(`probe marks failed ${error instanceof Error ? error.name : 'unknown'}`)
  }
  let alert: ProbeResult['alert'] = 'none'
  const message = state === 'unavailable' ? null : probeMessage({ checkedAt: '', checks, failing, changed, first }, deps.version, at)
  if (message !== null) {
    alert = deps.send === null ? 'off' : await deps.send(message).catch(() => 'not_sent' as const)
    if (alert === 'not_sent') {
      // Telegram surely did not take it: the state goes back, and the next run says it again.
      try {
        for (const { target, to } of changed) {
          if (to === 'failing') await marks.remove(ids.down[target])
          else await marks.add(ids.down[target], at + DOWN_MARK_MS)
        }
        if (first) await marks.remove(ids.started)
      } catch {
        deps.log('probe marks undo failed')
      }
    }
  }
  const summary = PROBE_TARGETS.map((target) => `${target}=${checks[target].detail}`).join(' ')
  deps.log(`probe ${summary} changed=${changed.length} first=${first ? 1 : 0} alert=${alert} state=${state}`)
  return { checkedAt: new Date(at).toISOString(), checks, failing, changed, first, alert, state }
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
