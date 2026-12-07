// In-memory TTL cache with request coalescing: concurrent misses for one key share a
// single upstream call. Bounded by entry count; the oldest entries leave first.
//
// When a reload fails, the caller may accept the last good value for a while (`staleForMs`):
// screens then show it with its original "as of" time instead of an error. Nothing older than
// `maxAgeMs` is ever served or kept.

interface Entry<T> {
  value: T
  storedAt: number
  expiresAt: number
}

export interface Cached<T> {
  value: T
  /** When the value was fetched from upstream (ms since epoch). */
  storedAt: number
  hit: boolean
  /** The reload failed and this is the last good value. */
  stale: boolean
}

export interface CacheOptions {
  /** Entries older than this are dropped and never served, fresh or stale. */
  maxAgeMs?: number
}

export interface GetOptions {
  /** After a failed reload, serve the last value if it is at most this old. */
  staleForMs?: number
  /** Which failures may be answered with a stale value; default: all. */
  canServeStale?: (error: unknown) => boolean
}

export class TtlCache<T> {
  private readonly entries = new Map<string, Entry<T>>()
  private readonly inflight = new Map<string, Promise<Entry<T>>>()
  private readonly maxEntries: number
  private readonly now: () => number
  private readonly maxAgeMs: number
  hits = 0
  misses = 0
  staleServed = 0

  constructor(maxEntries = 5000, now: () => number = Date.now, options: CacheOptions = {}) {
    this.maxEntries = maxEntries
    this.now = now
    this.maxAgeMs = options.maxAgeMs ?? Number.POSITIVE_INFINITY
  }

  async get(key: string, ttlMs: number, load: () => Promise<T>, options: GetOptions = {}): Promise<Cached<T>> {
    const entry = this.current(key)
    if (entry && entry.expiresAt > this.now()) {
      this.hits += 1
      return { value: entry.value, storedAt: entry.storedAt, hit: true, stale: false }
    }
    this.misses += 1
    let pending = this.inflight.get(key)
    if (!pending) {
      pending = load()
        .then((value) => {
          const storedAt = this.now()
          const fresh = { value, storedAt, expiresAt: storedAt + ttlMs }
          this.entries.delete(key)
          this.entries.set(key, fresh)
          this.evict()
          return fresh
        })
        .finally(() => this.inflight.delete(key))
      this.inflight.set(key, pending)
    }
    try {
      const fresh = await pending
      return { value: fresh.value, storedAt: fresh.storedAt, hit: false, stale: false }
    } catch (error) {
      const last = this.current(key)
      const staleFor = Math.min(options.staleForMs ?? 0, this.maxAgeMs)
      if (last && this.now() - last.storedAt <= staleFor && (options.canServeStale?.(error) ?? true)) {
        this.staleServed += 1
        return { value: last.value, storedAt: last.storedAt, hit: true, stale: true }
      }
      throw error
    }
  }

  /** The fresh value for `key`, without loading anything. */
  peek(key: string): Cached<T> | undefined {
    const entry = this.current(key)
    if (!entry || entry.expiresAt <= this.now()) return undefined
    return { value: entry.value, storedAt: entry.storedAt, hit: true, stale: false }
  }

  set(key: string, value: T, ttlMs: number): void {
    const storedAt = this.now()
    this.entries.delete(key)
    this.entries.set(key, { value, storedAt, expiresAt: storedAt + ttlMs })
    this.evict()
  }

  get size(): number {
    return this.entries.size
  }

  /** The entry for `key` unless it is older than the maximum age (then it is dropped). */
  private current(key: string): Entry<T> | undefined {
    const entry = this.entries.get(key)
    if (entry && this.now() - entry.storedAt > this.maxAgeMs) {
      this.entries.delete(key)
      return undefined
    }
    return entry
  }

  private evict(): void {
    while (this.entries.size > this.maxEntries) {
      const oldest = this.entries.keys().next().value
      if (oldest === undefined) return
      this.entries.delete(oldest)
    }
  }
}
