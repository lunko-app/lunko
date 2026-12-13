// What the Solana JSON-RPC proxy keeps of the provider's answers, in this instance's memory. Every call
// to the provider spends credits, and the app reads the same payments again and again: a receipt each
// time a chat opens, every row of Activity each time the app starts.
//
// An answer belongs to one request: its cluster, its method and its params, with object keys in any
// order and the JSON-RPC id aside. How long it stays:
//
// | Answer                                          | Kept                                                  |
// | ----------------------------------------------- | ----------------------------------------------------- |
// | getTransaction found, its block finalized       | a day: a finalized transaction never changes          |
// | getTransaction found, its block not finalized   | a few seconds; a day once the finalized slot passes it |
// | anything else                                   | not kept                                              |
//
// A payment the network does not show yet is not kept: a receipt looks again every 2 seconds, and a
// kept empty answer would only show the payment later, without saving a call. Nor is an account read:
// while a stock order fills, the app reads the balance every 1.5 seconds to see what arrived. The
// lookups of a payment (PAYMENT_LOOKUPS) never share a call already on its way either. The app reads
// the block height and then looks for the payment: an answer that left the network before that read
// could show a payment that landed in between as never sent, which invites the person to pay twice.
// Other requests of one item that are the same and arrive while one of them is on its way share its
// answer (rpc.ts).
//
// The memory is bounded by bytes and by entries; the answer used least recently leaves first.

import { createHash } from 'node:crypto'

import { isExactNumber, numberOf } from './http.ts'
import type { Cluster } from './rpc.ts'

/** Methods that change the chain: their answers are neither kept nor shared. */
export const WRITE_METHODS: ReadonlySet<string> = new Set(['requestAirdrop', 'sendTransaction'])

/**
 * Lookups of a payment, which the app makes after it reads the block height: none shares a call already
 * on its way, and only a transaction found is kept.
 */
export const PAYMENT_LOOKUPS: ReadonlySet<string> = new Set([
  'getSignatureStatuses',
  'getSignaturesForAddress',
  'getTransaction',
])

/** A transaction whose block is finalized. */
export const TRANSACTION_FINAL_TTL_MS = 24 * 3_600_000
/** A transaction found whose block is not finalized yet. */
export const TRANSACTION_RECENT_TTL_MS = 5_000

/** What each kept answer costs on top of its text: the key, the entry, the map slot. */
const ENTRY_OVERHEAD_BYTES = 160

/** Expired answers leave at most this often (and whenever the bounds need room). */
const SWEEP_EVERY_MS = 60_000

/** An answer that still waits for its block to be finalized this long after it expired is let go. */
const FINALITY_WAIT_MS = 10 * 60_000

export interface CacheLimits {
  /** All kept answers together, in bytes. */
  maxBytes: number
  maxEntries: number
  /** A larger answer is passed on and not kept. */
  maxEntryBytes: number
}

export const DEFAULT_CACHE_LIMITS: CacheLimits = {
  maxBytes: 64 * 1024 * 1024,
  maxEntries: 50_000,
  maxEntryBytes: 512 * 1024,
}

/**
 * The text of a JSON value with the keys of every object sorted and every number as it was written: one
 * text for one request, whatever the order of its keys. Values come from `parseJsonExact`.
 */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null'
  if (isExactNumber(value)) return value.rawJSON
  if (Array.isArray(value)) return `[${value.map((item) => canonicalJson(item)).join(',')}]`
  const fields = Object.entries(value)
    .filter(([, item]) => item !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
  return `{${fields.map(([key, item]) => `${JSON.stringify(key)}:${canonicalJson(item)}`).join(',')}}`
}

/** The key of a request: its cluster, method and params (none counts as `[]`), never its id. */
export function requestKey(cluster: Cluster, method: string, params: unknown): string {
  return createHash('sha256')
    .update(`${cluster}\n${method}\n${canonicalJson(params === undefined ? [] : params)}`)
    .digest('base64url')
}

/**
 * How a method's answers are handled: neither kept nor shared; shared while on the way (by requests of
 * one item, rpc.ts); or kept once found, and never shared (a transaction).
 */
export type Keeping = 'never' | 'share' | 'transaction'

export function keepingOf(method: string): Keeping {
  if (method === 'getTransaction') return 'transaction'
  if (WRITE_METHODS.has(method) || PAYMENT_LOOKUPS.has(method)) return 'never'
  return 'share'
}

/** Whether the config object at `params[index]` asks for finalized data: it does unless it names another commitment. */
function asksFinalizedAt(params: unknown, index: number): boolean {
  const config = Array.isArray(params) ? params[index] : undefined
  const commitment =
    config !== null && typeof config === 'object' ? (config as { commitment?: unknown }).commitment : undefined
  // The provider's default commitment is `finalized`.
  return commitment === undefined || commitment === 'finalized'
}

/** Whether a getTransaction request asks for finalized blocks only: it does unless it says `confirmed`. */
export function asksFinalized(params: unknown): boolean {
  return asksFinalizedAt(params, 1)
}

/**
 * The newest slot an answer shows to be finalized, or null. A signature the network calls finalized
 * sits in a finalized block, so the finalized slot is at least that block's: lists of signatures and
 * signature statuses carry this, and so does getSlot asked for finalized data. Edge learns the finalized
 * slot from them without a call of its own.
 */
export function finalizedSlotIn(method: string, params: unknown, result: unknown): number | null {
  const slotOf = (value: unknown) => {
    const slot = numberOf(value)
    return Number.isSafeInteger(slot) && slot >= 0 ? slot : null
  }
  if (method === 'getSlot') return asksFinalizedAt(params, 0) ? slotOf(result) : null
  let rows: unknown
  if (method === 'getSignaturesForAddress') rows = result
  else if (method === 'getSignatureStatuses' && result !== null && typeof result === 'object') {
    rows = (result as { value?: unknown }).value
  }
  if (!Array.isArray(rows)) return null
  let newest: number | null = null
  for (const row of rows) {
    if (row === null || typeof row !== 'object') continue
    const { confirmationStatus, slot } = row as { confirmationStatus?: unknown; slot?: unknown }
    const value = confirmationStatus === 'finalized' ? slotOf(slot) : null
    if (value !== null && (newest === null || value > newest)) newest = value
  }
  return newest
}

/** How long to keep one answer, and the slot the finalized slot must reach before it stays a day. */
export interface Keep {
  ttlMs: number
  /** Set when the answer becomes final only once the finalized slot reaches this slot. */
  finalAtSlot: number | null
}

const NOT_KEPT: Keep = { ttlMs: 0, finalAtSlot: null }

/**
 * How long the `result` of one answer may be kept. `finalizedSlot` is the newest finalized slot this
 * instance knows of. Errors are never kept: the caller passes results only.
 */
export function keepFor(method: string, params: unknown, result: unknown, finalizedSlot: number): Keep {
  // Not shown yet: the next look asks the network again.
  if (keepingOf(method) !== 'transaction' || result === null || typeof result !== 'object') return NOT_KEPT
  // Asked for finalized blocks only, the network shows nothing else.
  if (asksFinalized(params)) return { ttlMs: TRANSACTION_FINAL_TTL_MS, finalAtSlot: null }
  const slot = numberOf((result as { slot?: unknown }).slot)
  if (!Number.isSafeInteger(slot) || slot < 0) return { ttlMs: TRANSACTION_RECENT_TTL_MS, finalAtSlot: null }
  if (slot <= finalizedSlot) return { ttlMs: TRANSACTION_FINAL_TTL_MS, finalAtSlot: null }
  return { ttlMs: TRANSACTION_RECENT_TTL_MS, finalAtSlot: slot }
}

interface Entry {
  /** The answer's `result`, as exact JSON text. */
  text: string
  bytes: number
  expiresAt: number
  /** The answer becomes final (and is kept a day) once the finalized slot reaches this slot. */
  finalAtSlot: number | null
}

export class RpcAnswerCache {
  private readonly entries = new Map<string, Entry>()
  private readonly now: () => number
  private readonly limits: CacheLimits
  private bytesUsed = 0
  private lastSweep: number
  hits = 0
  stored = 0
  evicted = 0

  constructor(now: () => number = Date.now, limits: CacheLimits = DEFAULT_CACHE_LIMITS) {
    this.now = now
    this.limits = limits
    this.lastSweep = now()
  }

  /**
   * The kept `result` for `key` while it is fresh, or once it is final: an answer waiting for its block
   * is final as soon as `finalizedSlot` reaches its slot, and then stays a day.
   */
  lookup(key: string, finalizedSlot: number): string | undefined {
    const entry = this.entries.get(key)
    if (!entry) return undefined
    const now = this.now()
    if (entry.expiresAt <= now) {
      if (entry.finalAtSlot === null) {
        this.remove(key, entry)
        return undefined
      }
      if (entry.finalAtSlot > finalizedSlot) return undefined
      entry.expiresAt = now + TRANSACTION_FINAL_TTL_MS
      entry.finalAtSlot = null
    }
    // The most recently used goes last; the first in the map leaves first.
    this.entries.delete(key)
    this.entries.set(key, entry)
    this.hits += 1
    return entry.text
  }

  /** The slot an expired answer for `key` waits for, if it waits for its block to be finalized. */
  waitingSlot(key: string): number | null {
    const entry = this.entries.get(key)
    return entry && entry.expiresAt <= this.now() ? entry.finalAtSlot : null
  }

  store(key: string, text: string, keep: Keep): void {
    const known = this.entries.get(key)
    if (known) this.remove(key, known)
    const bytes = Buffer.byteLength(text, 'utf8') + ENTRY_OVERHEAD_BYTES
    if (keep.ttlMs <= 0 || bytes > this.limits.maxEntryBytes) return
    this.entries.set(key, { text, bytes, expiresAt: this.now() + keep.ttlMs, finalAtSlot: keep.finalAtSlot })
    this.bytesUsed += bytes
    this.stored += 1
    this.sweepIfDue()
    while (this.bytesUsed > this.limits.maxBytes || this.entries.size > this.limits.maxEntries) {
      const oldest = this.entries.entries().next().value
      if (oldest === undefined) break
      this.remove(oldest[0], oldest[1])
      this.evicted += 1
    }
  }

  get size(): number {
    return this.entries.size
  }

  get bytes(): number {
    return this.bytesUsed
  }

  private remove(key: string, entry: Entry): void {
    this.entries.delete(key)
    this.bytesUsed -= entry.bytes
  }

  /** Lets expired answers go, except those still waiting (not too long) for their block to be finalized. */
  private sweepIfDue(): void {
    const now = this.now()
    if (now - this.lastSweep < SWEEP_EVERY_MS) return
    this.lastSweep = now
    for (const [key, entry] of this.entries) {
      if (entry.expiresAt > now) continue
      if (entry.finalAtSlot !== null && now - entry.expiresAt < FINALITY_WAIT_MS) continue
      this.remove(key, entry)
    }
  }
}
