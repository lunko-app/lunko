// Fixed-window limiter, kept in memory. Each Edge instance keeps its own counters, so N instances
// admit N times the limit; the hosting proxy adds its own. Keys are client networks
// (`limitKeys` in network.ts) or accounts, never raw header values.

/** The most keys one limiter tracks; past it, new keys share one overflow bucket. */
export const MAX_LIMITER_KEYS = 100_000

/** How often at most the windows that are over are dropped: a daily limit keeps no day of spent keys. */
export const PRUNE_EVERY_MS = 60_000

/** How often at most a full map is swept again before a new key goes to the overflow bucket. */
const FULL_PRUNE_EVERY_MS = 1000

/** The bucket new keys share while the map is full. No network or account key has this form. */
const OVERFLOW_KEY = '\u0000overflow'

/**
 * One key a request counts under, and how many times the limit it may take. A wide network (an IPv6
 * /48) counts all its clients together, so it cannot fill the map with keys of its own.
 */
export interface LimitKey {
  key: string
  scale: number
}

export class RateLimiter {
  private readonly windows = new Map<string, { start: number; count: number }>()
  private readonly limit: number
  private readonly windowMs: number
  private readonly now: () => number
  private readonly maxKeys: number
  private lastPrune: number
  private lastFullPrune: number

  constructor(limit: number, windowMs = 60_000, now: () => number = Date.now, maxKeys = MAX_LIMITER_KEYS) {
    this.limit = limit
    this.windowMs = windowMs
    this.now = now
    this.maxKeys = maxKeys
    this.lastPrune = now()
    this.lastFullPrune = this.lastPrune
  }

  /**
   * Takes `cost` units under every key; returns true when the request may pass. A refused request takes
   * nothing and adds no key, so a batch too big for what is left still leaves the rest for smaller
   * requests, and refused requests cannot fill the map.
   */
  take(keys: string | readonly LimitKey[], cost = 1): boolean {
    const now = this.now()
    if (now - this.lastPrune >= Math.min(this.windowMs, PRUNE_EVERY_MS)) this.prune(now)
    // Two keys in the overflow bucket count there once, under the stricter limit.
    const slots = new Map<string, number>()
    for (const { key, scale } of keysOf(keys)) {
      const slot = this.slotOf(key, now)
      slots.set(slot, Math.min(slots.get(slot) ?? Number.POSITIVE_INFINITY, this.limit * scale))
    }
    for (const [slot, limit] of slots) if (this.used(slot, now) + cost > limit) return false
    for (const slot of slots.keys()) {
      let window = this.windows.get(slot)
      if (!window || now - window.start >= this.windowMs) {
        window = { start: now, count: 0 }
        this.windows.set(slot, window)
      }
      window.count += cost
    }
    return true
  }

  /** Milliseconds until every window of `keys` has started over. */
  resetInMs(keys: string | readonly LimitKey[]): number {
    const now = this.now()
    let wait = 0
    for (const { key } of keysOf(keys)) {
      const window = this.windows.get(this.windows.has(key) ? key : OVERFLOW_KEY)
      if (window) wait = Math.max(wait, window.start + this.windowMs - now)
    }
    return wait
  }

  /** How many keys are tracked now, the overflow bucket included. */
  get size(): number {
    return this.windows.size
  }

  /** What a slot has taken in its current window. */
  private used(slot: string, now: number): number {
    const window = this.windows.get(slot)
    return window && now - window.start < this.windowMs ? window.count : 0
  }

  /**
   * The key itself while it is tracked or there is room; once the map is full, the windows that are
   * over go first (at most once a second), and only then does a new key share the overflow bucket.
   */
  private slotOf(key: string, now: number): string {
    if (this.windows.has(key) || this.windows.size < this.maxKeys) return key
    if (now - this.lastFullPrune >= FULL_PRUNE_EVERY_MS) {
      this.lastFullPrune = now
      this.prune(now)
      if (this.windows.size < this.maxKeys) return key
    }
    return OVERFLOW_KEY
  }

  /** Drops the windows that are over. */
  private prune(now: number): void {
    this.lastPrune = now
    for (const [key, window] of this.windows) {
      if (now - window.start >= this.windowMs) this.windows.delete(key)
    }
  }
}

function keysOf(keys: string | readonly LimitKey[]): readonly LimitKey[] {
  return typeof keys === 'string' ? [{ key: keys, scale: 1 }] : keys
}
