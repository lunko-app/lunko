// Fixed-window limiter, kept in memory. Each Edge instance keeps its own counters, so N instances
// admit N times the limit; the hosting proxy adds its own. Keys are client networks
// (`limitKey` in network.ts) or accounts, never raw header values.

/** The most keys one limiter tracks; past it, new keys share one overflow bucket. */
export const MAX_LIMITER_KEYS = 100_000

/** The bucket new keys share while the map is full. No network or account key has this form. */
const OVERFLOW_KEY = '\u0000overflow'

export class RateLimiter {
  private readonly windows = new Map<string, { start: number; count: number }>()
  private readonly limit: number
  private readonly windowMs: number
  private readonly now: () => number
  private readonly maxKeys: number
  private lastPrune: number

  constructor(limit: number, windowMs = 60_000, now: () => number = Date.now, maxKeys = MAX_LIMITER_KEYS) {
    this.limit = limit
    this.windowMs = windowMs
    this.now = now
    this.maxKeys = maxKeys
    this.lastPrune = now()
  }

  /**
   * Takes `cost` units for `key`; returns true when the request may pass. A refused request takes
   * nothing, so a batch too big for what is left still leaves the rest for smaller requests.
   */
  take(key: string, cost = 1): boolean {
    const now = this.now()
    if (now - this.lastPrune >= this.windowMs) this.prune(now)
    const slot = this.slotOf(key)
    let window = this.windows.get(slot)
    if (!window || now - window.start >= this.windowMs) {
      window = { start: now, count: 0 }
      this.windows.set(slot, window)
    }
    if (window.count + cost > this.limit) return false
    window.count += cost
    return true
  }

  /** Milliseconds until the window of `key` starts over. */
  resetInMs(key: string): number {
    const window = this.windows.get(this.slotOf(key))
    return window ? Math.max(0, window.start + this.windowMs - this.now()) : 0
  }

  /** How many keys are tracked now, the overflow bucket included. */
  get size(): number {
    return this.windows.size
  }

  /** The key itself while it is tracked or there is room; the shared overflow bucket once the map is full. */
  private slotOf(key: string): string {
    if (this.windows.has(key) || this.windows.size < this.maxKeys) return key
    return OVERFLOW_KEY
  }

  /** Drops the windows that are over; runs at most once a window. */
  private prune(now: number): void {
    this.lastPrune = now
    for (const [key, window] of this.windows) {
      if (now - window.start >= this.windowMs) this.windows.delete(key)
    }
  }
}
