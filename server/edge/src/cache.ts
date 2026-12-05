// In-memory TTL cache with request coalescing: concurrent misses for one key share a
// single upstream call. Bounded by entry count; the oldest entries leave first.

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
}

export class TtlCache<T> {
  private readonly entries = new Map<string, Entry<T>>()
  private readonly inflight = new Map<string, Promise<Entry<T>>>()
  private readonly maxEntries: number
  private readonly now: () => number
  hits = 0
  misses = 0

  constructor(maxEntries = 5000, now: () => number = Date.now) {
    this.maxEntries = maxEntries
    this.now = now
  }

  async get(key: string, ttlMs: number, load: () => Promise<T>): Promise<Cached<T>> {
    const entry = this.entries.get(key)
    if (entry && entry.expiresAt > this.now()) {
      this.hits += 1
      return { value: entry.value, storedAt: entry.storedAt, hit: true }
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
    const fresh = await pending
    return { value: fresh.value, storedAt: fresh.storedAt, hit: false }
  }

  get size(): number {
    return this.entries.size
  }

  private evict(): void {
    while (this.entries.size > this.maxEntries) {
      const oldest = this.entries.keys().next().value
      if (oldest === undefined) return
      this.entries.delete(oldest)
    }
  }
}
