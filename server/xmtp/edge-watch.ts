// Mia's watch over Lunko Edge: a line of its own, outside Vercel and GitHub. Every few minutes she reads
// Edge's public GET /health and GET /health/upstream and tells the operator's Telegram chat, once per
// change, when Edge stops answering or its own watcher (server/edge/src/probe.ts) stops running, and when
// either comes back. Which provider fails is Edge's watcher's to tell; this tells what Edge cannot tell
// about itself. A change counts once two rounds in a row, at least four minutes apart, agree, so one slow
// answer is never a message, and neither is a short break while the platform starts her again and again.
//
// What was seen and what was told live in a small file on her volume: what is still to tell stays owed
// until Telegram has taken it (a restart neither loses it nor repeats what was told). One Telegram may have
// taken is said once more, a round later, and then counted as told: a fault gives at most one more copy. Off without EDGE_WATCH_TELEGRAM_TOKEN and EDGE_WATCH_TELEGRAM_CHAT (Fly secrets). It
// reads public answers only, its messages name no person and no conversation, and the token is never
// logged.

import { readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

export type EdgeState = 'up' | 'down'
/** `silent`: Edge answers, but its watcher last ran too long ago, or its state cannot be read. */
export type WatcherState = 'running' | 'silent'
export type Delivery = 'sent' | 'unsure' | 'not_sent'

/** How often a round runs: two in a row make a change, so a change is told in about ten minutes. */
export const EDGE_WATCH_EVERY_MS = 5 * 60_000
/**
 * A round agrees with a verdict only this long after the round that first saw it, and a message Telegram
 * may have taken is said again only this long after: rounds of a running watch are five minutes apart, so
 * only starts in quick succession (the platform starting her again and again) wait.
 */
export const CONFIRM_AFTER_MS = 4 * 60_000
/** Edge's watcher runs every ten minutes: past this it counts as silent. */
export const WATCHER_STALE_MINUTES = 30
/** One read of Edge waits this long. */
export const READ_TIMEOUT_MS = 15_000
/** Before /health counts as not answering in a round, it gets a second try after this pause. */
export const RETRY_PAUSE_MS = 15_000
/** How long Telegram gets to take one message. */
export const SEND_TIMEOUT_MS = 8_000
/**
 * How long her process waits, before it exits, for the round under way: a round takes at most two reads
 * of /health with the pause between them and one message, under a minute.
 */
export const SETTLE_MS = 60_000

export interface EdgeWatchSettings {
  /** Edge's GET /health; /health/upstream is read beside it. */
  healthUrl: string
  token: string
  chat: string
  statePath: string
  telegramBase: string
}

/** The settings from the environment, or why the watch stays off (never a secret's value). */
export function edgeWatchFromEnv(
  env: Record<string, string | undefined>,
  dataDir: string,
  edgeUrl: string,
): { settings: EdgeWatchSettings | null; off: string | null } {
  const token = env.EDGE_WATCH_TELEGRAM_TOKEN?.trim() ?? ''
  const chat = env.EDGE_WATCH_TELEGRAM_CHAT?.trim() ?? ''
  if (token === '' && chat === '') return { off: 'no Telegram chat set for it', settings: null }
  if (token === '') return { off: 'EDGE_WATCH_TELEGRAM_TOKEN is missing', settings: null }
  if (chat === '') return { off: 'EDGE_WATCH_TELEGRAM_CHAT is missing', settings: null }
  if (!/^\d{5,16}:[A-Za-z0-9_-]{30,64}$/.test(token)) {
    return { off: 'EDGE_WATCH_TELEGRAM_TOKEN is not a bot token', settings: null }
  }
  if (!/^-?\d{1,20}$/.test(chat)) return { off: 'EDGE_WATCH_TELEGRAM_CHAT is not a chat id', settings: null }
  const healthUrl = env.EDGE_WATCH_URL?.trim() || new URL('/health', edgeUrl).toString()
  try {
    if (new URL(healthUrl).protocol !== 'https:' && !/^http:\/\/(127\.0\.0\.1|localhost)[:/]/.test(healthUrl)) {
      return { off: 'EDGE_WATCH_URL must be https', settings: null }
    }
  } catch {
    return { off: 'EDGE_WATCH_URL is not a URL', settings: null }
  }
  return {
    off: null,
    settings: {
      chat,
      healthUrl,
      statePath: join(dataDir, 'edge-watch.json'),
      telegramBase: 'https://api.telegram.org',
      token,
    },
  }
}

interface Pair {
  edge: EdgeState
  watcher: WatcherState
}

/** Kept on her volume between rounds and restarts. */
export interface WatchState {
  /** What two rounds in a row agreed on. */
  seen: Pair
  /** What the chat was last told. Where it differs from `seen`, a message is owed. */
  told: Pair
  /** A verdict seen once, waiting for a later round to agree. */
  next: Partial<Pair>
  /** When the round that first saw each verdict of `next` started. */
  nextAt: Partial<Record<keyof Pair, number>>
  /** Whether the chat was told that she watches (the first message, once per volume). */
  started: boolean
  /** A message Telegram may have taken (no answer in time, a 5xx), and when: said once more, then told. */
  unsure: { at: number; text: string } | null
}

const GOOD: Pair = { edge: 'up', watcher: 'running' }

export function freshState(): WatchState {
  return { next: {}, nextAt: {}, seen: { ...GOOD }, started: false, told: { ...GOOD }, unsure: null }
}

/** The saved state, or a fresh one when there is none or it cannot be read. */
export function readState(path: string): WatchState {
  try {
    const saved = JSON.parse(readFileSync(path, 'utf8')) as Partial<WatchState>
    const pair = (value: unknown): Pair | null => {
      const v = value as Partial<Pair> | null
      return v && (v.edge === 'up' || v.edge === 'down') && (v.watcher === 'running' || v.watcher === 'silent')
        ? { edge: v.edge, watcher: v.watcher }
        : null
    }
    const seen = pair(saved.seen)
    const told = pair(saved.told)
    if (!seen || !told || typeof saved.started !== 'boolean') return freshState()
    const next: Partial<Pair> = {}
    if (saved.next?.edge === 'up' || saved.next?.edge === 'down') next.edge = saved.next.edge
    if (saved.next?.watcher === 'running' || saved.next?.watcher === 'silent') next.watcher = saved.next.watcher
    // A verdict without its time (a file from before) is agreed with by the next round, as it was then.
    const nextAt: Partial<Record<keyof Pair, number>> = {}
    for (const target of Object.keys(next) as (keyof Pair)[]) {
      const at = saved.nextAt?.[target]
      nextAt[target] = typeof at === 'number' && Number.isFinite(at) ? at : 0
    }
    const unsure =
      typeof saved.unsure?.at === 'number' && Number.isFinite(saved.unsure.at) && typeof saved.unsure.text === 'string'
        ? { at: saved.unsure.at, text: saved.unsure.text }
        : null
    return { next, nextAt, seen, started: saved.started, told, unsure }
  } catch {
    return freshState()
  }
}

/** Written whole to a new file and moved over the old one, so a crash never leaves half a state. */
export function writeState(path: string, state: WatchState): void {
  writeFileSync(`${path}.new`, `${JSON.stringify(state)}\n`)
  renameSync(`${path}.new`, path)
}

const LINES = {
  edge: {
    down: '🔴 Lunko Edge не відповідає: дві перевірки поспіль. Застосунок не читає ринок і не входить.',
    up: '🟢 Lunko Edge знову відповідає.',
  },
  watcher: {
    running: '🟢 Сторож Lunko Edge знову перевіряє постачальників.',
    silent: `🟠 Сторож Lunko Edge мовчить: не запускався понад ${WATCHER_STALE_MINUTES} хв або не читає свій стан. Про збої постачальників він зараз не скаже.`,
  },
}
const START = 'Mia стежить за Lunko Edge з Fly: напишу, якщо Edge перестане відповідати або його сторож замовкне.'

/**
 * What the chat is owed: the start line once, then each change not yet told, Edge first. A change waits
 * while the last round saw it turning back, so a change gone before it could be told is never told.
 */
export function owedMessage(state: WatchState): { text: string | null; owed: (keyof Pair)[] } {
  const owed: (keyof Pair)[] = []
  if (state.seen.edge !== state.told.edge && state.next.edge === undefined) owed.push('edge')
  // While Edge is down its watcher is left out: Edge down says it all.
  if (state.seen.edge === 'up' && state.seen.watcher !== state.told.watcher && state.next.watcher === undefined) {
    owed.push('watcher')
  }
  const lines = [
    ...(state.started ? [] : [START]),
    ...owed.map((target) => (target === 'edge' ? LINES.edge[state.seen.edge] : LINES.watcher[state.seen.watcher])),
  ]
  return { owed, text: lines.length === 0 ? null : lines.join('\n') }
}

/**
 * The verdicts of a round that started at `at` into the state: a new verdict counts once a round at least
 * CONFIRM_AFTER_MS later agrees with it. One that agrees sooner leaves it waiting, with its first time.
 */
export function applyVerdicts(
  state: WatchState,
  edge: EdgeState,
  watcher: WatcherState | null,
  at: number,
): WatchState {
  const next: Partial<Pair> = {}
  const nextAt: Partial<Record<keyof Pair, number>> = {}
  const seen = { ...state.seen }
  const verdict = <K extends keyof Pair>(target: K, value: Pair[K]) => {
    const since = state.next[target] === value ? (state.nextAt[target] ?? 0) : at
    if (state.next[target] === value && at - since >= CONFIRM_AFTER_MS) {
      seen[target] = value
      return
    }
    next[target] = value
    nextAt[target] = since
  }
  if (edge !== seen.edge) verdict('edge', edge)
  if (seen.edge === 'up' && watcher !== null && watcher !== seen.watcher) verdict('watcher', watcher)
  // No verdict on the watcher this round (Edge down, or its answer unreadable): a pending one waits.
  if (seen.edge === 'up' && watcher === null && state.next.watcher !== undefined) {
    next.watcher = state.next.watcher
    nextAt.watcher = state.nextAt.watcher ?? 0
  }
  return { ...state, next, nextAt, seen }
}

type Fetch = typeof fetch

export interface WatchDeps {
  fetch?: Fetch
  now?: () => number
  sleep?: (ms: number) => Promise<void>
  log?: (line: string) => void
}

export interface RoundReport {
  edge: EdgeState
  watcher: WatcherState | null
  /** What the chat counts as told after this round: taken by Telegram, or said twice without an answer. */
  told: (keyof Pair)[]
  /** null: nothing was sent (nothing owed, or a message said a moment ago waits a round). */
  delivery: Delivery | null
}

export function createEdgeWatch(settings: EdgeWatchSettings, deps: WatchDeps = {}) {
  const fetchImpl = deps.fetch ?? fetch
  const now = deps.now ?? Date.now
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)))
  const log = deps.log ?? console.log

  async function getJson(url: string): Promise<{ status: number; body: Record<string, unknown> | null }> {
    const response = await fetchImpl(url, {
      headers: { 'cache-control': 'no-cache' },
      signal: AbortSignal.timeout(READ_TIMEOUT_MS),
    })
    const body = (await response.json().catch(() => null)) as Record<string, unknown> | null
    return { body, status: response.status }
  }

  async function edgeAnswers(): Promise<boolean> {
    try {
      const { body, status } = await getJson(settings.healthUrl)
      return status === 200 && body?.status === 'ok'
    } catch {
      return false
    }
  }

  async function readEdge(): Promise<EdgeState> {
    if (await edgeAnswers()) return 'up'
    await sleep(RETRY_PAUSE_MS)
    return (await edgeAnswers()) ? 'up' : 'down'
  }

  /** From Edge's coarse public answer `{ status, checkedAt }`; null when it could not be read. */
  async function readWatcher(): Promise<WatcherState | null> {
    try {
      const { body, status } = await getJson(new URL('/health/upstream', settings.healthUrl).toString())
      if (status !== 200 || body === null) return null
      const at = typeof body.checkedAt === 'string' ? Date.parse(body.checkedAt) : Number.NaN
      if (!Number.isFinite(at)) return 'silent'
      return now() - at <= WATCHER_STALE_MINUTES * 60_000 ? 'running' : 'silent'
    } catch {
      return null
    }
  }

  async function send(text: string): Promise<Delivery> {
    let response: Response
    try {
      response = await fetchImpl(`${settings.telegramBase}/bot${settings.token}/sendMessage`, {
        body: JSON.stringify({ chat_id: settings.chat, link_preview_options: { is_disabled: true }, text }),
        headers: { 'content-type': 'application/json' },
        method: 'POST',
        signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
      })
    } catch (error) {
      // A request that never left (no connection, no name) is not there; a cut one may be.
      const code = String((error as { cause?: { code?: unknown } })?.cause?.code ?? '')
      return /^(ENOTFOUND|EAI_AGAIN|ECONNREFUSED)$/.test(code) ? 'not_sent' : 'unsure'
    }
    const answer = (await response.json().catch(() => null)) as { ok?: unknown } | null
    if (response.ok && answer?.ok === true) return 'sent'
    // A 4xx is Telegram refusing it (a wrong token, a gone chat, too many requests): it is not there.
    return response.status >= 400 && response.status < 500 ? 'not_sent' : 'unsure'
  }

  let running: Promise<RoundReport> | null = null

  /** The round under way, settled either way, or at once when none runs; never longer than `maxMs`. */
  async function settle(maxMs: number): Promise<void> {
    const current = running
    if (current === null) return
    let timer: ReturnType<typeof setTimeout> | undefined
    await Promise.race([
      current.then(
        () => undefined,
        () => undefined,
      ),
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, maxMs)
      }),
    ])
    clearTimeout(timer)
  }

  /** One round; a call while a round runs waits for that round. */
  function round(): Promise<RoundReport> {
    running ??= (async (): Promise<RoundReport> => {
      const at = now()
      const edge = await readEdge()
      const watcher = edge === 'up' ? await readWatcher() : null
      let state = applyVerdicts(readState(settings.statePath), edge, watcher, at)
      const { owed, text } = owedMessage(state)
      // What Telegram may have taken counts only for that very message: another one starts afresh.
      const unsure = text !== null && state.unsure?.text === text ? state.unsure : null
      state = { ...state, unsure }
      writeState(settings.statePath, state)
      let delivery: Delivery | null = null
      let told = false
      if (text !== null && (unsure === null || at - unsure.at >= CONFIRM_AFTER_MS)) {
        delivery = await send(text)
        // Said twice without an answer: counted as told, so a slow Telegram never floods the chat.
        told = delivery === 'sent' || (delivery === 'unsure' && unsure !== null)
        if (told) {
          const toldPair = { ...state.told }
          for (const target of owed) (toldPair as Record<string, string>)[target] = state.seen[target]
          state = { ...state, started: true, told: toldPair, unsure: null }
        } else if (delivery === 'unsure') {
          state = { ...state, unsure: { at, text } }
        }
        writeState(settings.statePath, state)
      }
      const said = owed.join('+') || 'start'
      log(
        `Edge watch: edge ${edge} · watcher ${watcher ?? 'not read'} · seen ${state.seen.edge}/${state.seen.watcher}` +
          (delivery !== null
            ? ` · told ${said}: ${delivery}${told && delivery === 'unsure' ? ', said twice: counted' : ''}`
            : text !== null
              ? ` · ${said} said a moment ago, maybe taken: again a round later`
              : ''),
      )
      return { delivery, edge, told: told ? owed : [], watcher }
    })().finally(() => {
      running = null
    })
    return running
  }

  return { round, settle }
}

export interface RunningWatch {
  /** Waits for the round under way, at most `maxMs`: her process calls it before it exits. */
  settle(maxMs?: number): Promise<void>
  stop(): void
}

/**
 * The watch in Mia's process: a round now and every EDGE_WATCH_EVERY_MS. The timer never keeps her
 * process alive on its own, and a failed round (her volume unwritable) is logged by its kind only.
 * When her messaging cannot start, or its stream ends, she settles the round before she exits: each
 * start then adds a round to the saved state, and starts in a row tell a down Edge once one comes at
 * least CONFIRM_AFTER_MS after the first that saw it.
 */
export function startEdgeWatch(
  settings: EdgeWatchSettings,
  log: (line: string) => void = console.log,
  deps: Omit<WatchDeps, 'log'> = {},
): RunningWatch {
  const watch = createEdgeWatch(settings, { ...deps, log })
  const tick = () =>
    void watch.round().catch((error: unknown) => log(`Edge watch round failed: ${(error as Error)?.name ?? 'error'}`))
  tick()
  const timer = setInterval(tick, EDGE_WATCH_EVERY_MS)
  timer.unref()
  log(`Edge watch on: ${new URL(settings.healthUrl).host}, every ${EDGE_WATCH_EVERY_MS / 60_000} min`)
  return { settle: (maxMs = SETTLE_MS) => watch.settle(maxMs), stop: () => clearInterval(timer) }
}
