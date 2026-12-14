// The guard and the mark of a wipe of this phone, in a module of their own so that the places that create keys
// and accounts can use them without importing the wipe itself.
//
// The guard lives in memory while a wipe runs: nothing makes new keys, opens messaging or saves an account then.
// The mark lives in the open store `lunko-wipe` (no personal data): the wipe's id, the steps still to run, and
// whether an account was saved after the wipe. The next start finishes the steps of the old account and never
// touches one saved since.

export const WIPE_STORE_ID = 'lunko-wipe'

export const WIPE_STEPS = ['keys', 'memory', 'files', 'stores', 'translator'] as const
export type WipeStep = (typeof WIPE_STEPS)[number]

export interface WipeMark {
  id: string
  steps: WipeStep[]
  /** An account was saved on this phone after the wipe: the steps left are dropped, not run over it. */
  accountAfter: boolean
}

const MARK_KEY = 'wipe-pending'

let guard = false
const listeners = new Set<(wiping: boolean) => void>()

export function setWipeGuard(on: boolean): void {
  guard = on
  for (const listener of listeners) listener(on)
}

/** True while a wipe runs. */
export function isWiping(): boolean {
  return guard
}

/** Calls back when the guard rises or lifts (the welcome screen's buttons wait for it). */
export function onWipeGuard(listener: (wiping: boolean) => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

let resumed: Promise<void> = Promise.resolve()

/** At start: the account is read only after `work` (finishing an unfinished wipe) is over. */
export function holdStartUntil(work: Promise<unknown>): void {
  resumed = work.then(
    () => undefined,
    () => undefined,
  )
}

/** Resolves once nothing left from a wipe is still running at start. */
export function startResumed(): Promise<void> {
  return resumed
}

export class WipeInProgress extends Error {
  constructor() {
    super('a wipe of this phone is running')
    this.name = 'WipeInProgress'
  }
}

/** Throws while a wipe runs; called first by everything that creates keys or an account. */
export function assertNotWiping(): void {
  if (guard) throw new WipeInProgress()
}

function markStore() {
  // Read when a mark is first needed: the account and key modules import this file, and their callers (and
  // tests) need no storage engine for the guard alone.
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { createMMKV } = require('react-native-mmkv') as typeof import('react-native-mmkv')
  return createMMKV({ id: WIPE_STORE_ID })
}

export function readWipeMark(): WipeMark | null {
  const raw = markStore().getString(MARK_KEY)
  if (!raw) return null
  try {
    const parsed = JSON.parse(raw) as Partial<WipeMark>
    if (typeof parsed.id !== 'string' || !Array.isArray(parsed.steps)) return null
    const steps = parsed.steps.filter((step): step is WipeStep => (WIPE_STEPS as readonly string[]).includes(step))
    return { accountAfter: parsed.accountAfter === true, id: parsed.id, steps }
  } catch {
    return null
  }
}

export function writeWipeMark(mark: WipeMark): void {
  markStore().set(MARK_KEY, JSON.stringify(mark))
}

export function dropWipeMark(): void {
  markStore().clearAll()
}

/** An account was just saved: a wipe left unfinished before it never runs over it. */
export function noteAccountSaved(): void {
  try {
    const mark = readWipeMark()
    if (mark) writeWipeMark({ ...mark, accountAfter: true })
  } catch {
    // No store on this surface (the computer's window, a test): then there is no mark to note either.
  }
}
