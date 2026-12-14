// Search by exact @name (README «Search by @name»). A person who turned on "Findable by handle" can be
// found by anyone who knows their exact @name: Edge answers a signed search with that person's inbox,
// and nothing else. Who searches is counted under keyed hashes (src/network-limits.ts); whom they looked
// for is written nowhere. One query answers every search, found or not, so every "not found" looks the
// same: a name that does not exist, search turned off, a deleted account, a name held or reserved, a
// reservation not moved to the app, an inbox not bound.

import { HttpError } from './http.ts'
import { MemoryInboxStore } from './inboxes.ts'
import { MemoryNameStore } from './names.ts'
import { counterHash, networkCounters } from './network-limits.ts'
import { connect, type Database } from './postgres.ts'
import type { ClientBucket } from './reservations.ts'
import { MemoryWalletStore } from './wallets.ts'
import type { NameFindLimits } from './config.ts'

const DAY_MS = 86_400_000

/** How long the search transaction may run in the database: well below the 10 s that `auto_explain` logs. */
export const FIND_STATEMENT_TIMEOUT = '3s'

/** What sets a searcher's own daily limit. */
export interface AskerFacts {
  /** The account shows the Seeker badge (`edge.wallets.sgt_mint` is set only then). */
  seekerBadge: boolean
  /** When the account's @name was claimed (ms), or null without a name. */
  nameCreatedAt: number | null
}

export interface FindableStore {
  readonly kind: 'memory' | 'postgres'
  /** Whether the account of `subject` can be found by its @name. */
  get(subject: string): Promise<boolean>
  /** Turns search by @name on or off for `subject`, which holds a @name; the state it has now. */
  set(subject: string, on: boolean): Promise<boolean>
  /** The searcher's own facts for its daily limit: one query about the searcher alone. */
  askerFacts(subject: string): Promise<AskerFacts>
  /**
   * The inbox of `handle` when its owner turned search on and bound an inbox, or null in every other
   * case, with one and the same query: it never names the searcher.
   */
  find(handle: string): Promise<string | null>
  /** Ends the database connection (tests and shutdown). */
  close?(): Promise<void>
}

/** The searcher's daily limit: the Seeker badge first, then the age of its @name. */
export function accountFindLimit(limits: NameFindLimits, facts: AskerFacts, now: number): number {
  if (facts.seekerBadge) return limits.seekerPerDay
  if (facts.nameCreatedAt === null || now - facts.nameCreatedAt < DAY_MS) return limits.newPerDay
  return limits.perDay
}

/**
 * The counters one search takes, all or none: the account's own under a keyed hash of its key subject,
 * then its networks, narrowest first. The account comes first, so a refusal at index 0 is the account's.
 */
export function nameFindCounters(
  secret: Buffer,
  subject: string,
  ip: string,
  now: number,
  limits: NameFindLimits,
  accountLimit: number,
): ClientBucket[] {
  return [
    {
      bucket: 'day',
      hash: counterHash(secret, 'name_find_account', subject, now),
      limit: accountLimit,
      rampFrom: null,
      rampStep: 1,
    },
    ...networkCounters(secret, 'name_find', ip, now, limits.network),
  ]
}

/** A JSON body that carries only `allowed` fields; anything else is refused before it is read. */
export function onlyFields(body: unknown, allowed: readonly string[]): Record<string, unknown> {
  if (body === null || typeof body !== 'object' || Array.isArray(body)) {
    throw new HttpError(400, 'invalid_body', 'the body is a JSON object')
  }
  const fields = body as Record<string, unknown>
  if (Object.keys(fields).some((key) => !allowed.includes(key))) {
    throw new HttpError(400, 'unknown_field', `only these fields: ${allowed.join(', ')}`)
  }
  return fields
}

/** For tests and local development: over the same memory stores Edge runs with. */
export class MemoryFindableStore implements FindableStore {
  readonly kind = 'memory'
  private readonly on = new Map<string, number>()
  private readonly names: MemoryNameStore
  private readonly inboxes: MemoryInboxStore
  private readonly wallets: MemoryWalletStore
  private readonly now: () => number

  constructor(
    stores: { names: MemoryNameStore; inboxes: MemoryInboxStore; wallets: MemoryWalletStore },
    now: () => number = Date.now,
  ) {
    this.names = stores.names
    this.inboxes = stores.inboxes
    this.wallets = stores.wallets
    this.now = now
  }

  async get(subject: string): Promise<boolean> {
    return this.on.has(subject) && (await this.names.nameOf(subject)) !== null
  }

  async set(subject: string, on: boolean): Promise<boolean> {
    if (!on) {
      this.on.delete(subject)
      return false
    }
    // As the table's key does: only an account that holds a @name.
    if ((await this.names.nameOf(subject)) === null) return false
    if (!this.on.has(subject)) this.on.set(subject, this.now())
    return true
  }

  async askerFacts(subject: string): Promise<AskerFacts> {
    const entry = this.names.entries().find((name) => name.subject === subject)
    const wallet = await this.wallets.get(subject)
    return { nameCreatedAt: entry ? entry.createdAt : null, seekerBadge: Boolean(wallet?.sgtMint) }
  }

  async find(handle: string): Promise<string | null> {
    const owner = await this.names.ownerOf(handle)
    if (owner === null || !this.on.has(owner)) return null
    return (await this.inboxes.get(owner))?.inboxId ?? null
  }

  /** Account deletion in memory: in Postgres the row goes with the name. */
  forget(subject: string): void {
    this.on.delete(subject)
  }
}

const FOREIGN_KEY_VIOLATION = '23503'

/** What the database tests watch; Edge itself passes nothing. */
export interface FindableStoreOptions {
  /** Every query and its parameters, as postgres.js sends them. */
  debug?: (connection: number, query: string, parameters: unknown[]) => void
  /** Runs inside the search's transaction, before its query. */
  inFindTransaction?: (tx: { unsafe: (query: string) => Promise<unknown> }) => Promise<void>
}

/**
 * The switch in Postgres (table `edge.findable`, sql/2026-12-15-name-findable.sql), reached through the
 * transaction pooler like the name registry. The row's key is the account, not its name: the switch
 * follows the person, and goes with their name when the account is deleted (`on delete cascade`).
 */
export function createPostgresFindableStore(
  databaseUrl: Database | string,
  options: FindableStoreOptions = {},
): FindableStore {
  const sql = connect(databaseUrl, options.debug ? { debug: options.debug } : {})
  return {
    kind: 'postgres',
    async get(subject) {
      const rows = await sql`select 1 from edge.findable where owner_subject = ${subject}`
      return rows.length > 0
    },
    async set(subject, on) {
      if (!on) {
        await sql`delete from edge.findable where owner_subject = ${subject}`
        return false
      }
      try {
        await sql`insert into edge.findable (owner_subject) values (${subject}) on conflict (owner_subject) do nothing`
        return true
      } catch (error) {
        // The name went in the meantime (the account was deleted): nothing to turn on.
        if ((error as { code?: string }).code === FOREIGN_KEY_VIOLATION) return false
        throw error
      }
    },
    async askerFacts(subject) {
      const rows = await sql<{ created_at: Date; seeker: boolean }[]>`
        select n.created_at, (w.sgt_mint is not null) as seeker
        from edge.names n left join edge.wallets w using (owner_subject)
        where n.owner_subject = ${subject}`
      const row = rows[0]
      return row
        ? { nameCreatedAt: row.created_at.getTime(), seekerBadge: row.seeker }
        : { nameCreatedAt: null, seekerBadge: false }
    },
    async find(handle) {
      // In a transaction of its own with a short statement timeout: the database's own log of slow
      // queries, which keeps their parameters, never sees a search.
      return (await sql.begin(async (tx) => {
        await tx.unsafe(`set local statement_timeout = '${FIND_STATEMENT_TIMEOUT}'`)
        await options.inFindTransaction?.(tx)
        const rows = await tx<{ inbox_id: string }[]>`
          select i.inbox_id from edge.names n
          join edge.findable f using (owner_subject)
          join edge.inboxes i using (owner_subject)
          where n.handle = ${handle}`
        return rows[0]?.inbox_id ?? null
      })) as string | null
    },
    async close() {
      await sql.end({ timeout: 5 })
    },
  }
}

/** The switch over the stores Edge runs with: in Postgres the same database, in memory the same stores. */
export function createFindableStore(
  database: Database | undefined,
  stores: { names: { kind: string }; inboxes: { kind: string }; wallets: { kind: string } },
  now: () => number,
): FindableStore {
  if (database && stores.names.kind === 'postgres') return createPostgresFindableStore(database)
  const { names, inboxes, wallets } = stores
  if (names instanceof MemoryNameStore && inboxes instanceof MemoryInboxStore && wallets instanceof MemoryWalletStore) {
    return new MemoryFindableStore({ inboxes, names, wallets }, now)
  }
  throw new Error('search by @name runs over the stores Edge runs with: all in memory or all in Postgres')
}
