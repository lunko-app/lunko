// Fixed-window limiter per client address, kept in memory. Each Edge instance keeps its
// own counters, so N instances admit N times the limit; the hosting proxy adds its own.

export class RateLimiter {
  private readonly windows = new Map<string, { start: number; count: number }>()
  private readonly limit: number
  private readonly windowMs: number
  private readonly now: () => number

  constructor(limit: number, windowMs = 60_000, now: () => number = Date.now) {
    this.limit = limit
    this.windowMs = windowMs
    this.now = now
  }

  /** Returns true when the request may pass. */
  take(key: string): boolean {
    const now = this.now()
    const window = this.windows.get(key)
    if (!window || now - window.start >= this.windowMs) {
      this.windows.set(key, { start: now, count: 1 })
      if (this.windows.size > 50_000) this.prune(now)
      return true
    }
    window.count += 1
    return window.count <= this.limit
  }

  /** Milliseconds until the window of `key` starts over. */
  resetInMs(key: string): number {
    const window = this.windows.get(key)
    return window ? Math.max(0, window.start + this.windowMs - this.now()) : 0
  }

  private prune(now: number): void {
    for (const [key, window] of this.windows) {
      if (now - window.start >= this.windowMs) this.windows.delete(key)
    }
  }
}
