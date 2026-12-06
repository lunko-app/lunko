// The registry of @names. A name is latin a–z, digits and `_`, 4–20 characters, which keeps out
// look-alike letters; the display name can be in any language and never reaches Edge. One name
// per device key, first come first served, never reassigned. Brand and service words are kept
// back from the first day.
//
// The registry stores the name, the key's subject and the time of the claim: no phone number,
// no wallet address, no messaging inbox. Finding someone by name is not offered here.

import postgres from 'postgres'

import { HttpError } from './http.ts'

export const HANDLE_PATTERN = /^[a-z0-9_]{4,20}$/

const RESERVED = new Set([
  'admin',
  'administrator',
  'coingecko',
  'help',
  'helpdesk',
  'info',
  'mia_demo',
  'moderator',
  'official',
  'root',
  'security',
  'seeker',
  'solana',
  'staff',
  'support',
  'system',
  'team',
  'wallet',
])

/** The normalised name, or a 400 for a name that can never be claimed. */
export function parseHandle(value: unknown): string {
  const handle = typeof value === 'string' ? value.trim().replace(/^@/, '').toLowerCase() : ''
  if (!HANDLE_PATTERN.test(handle)) {
    throw new HttpError(400, 'invalid_handle', 'handle: a–z, digits and _, 4–20 characters')
  }
  return handle
}

export function isReserved(handle: string): boolean {
  return RESERVED.has(handle) || handle.includes('lunko')
}

export type ClaimResult =
  | { status: 'claimed' | 'already_yours'; handle: string }
  | { status: 'taken' }
  | { status: 'key_has_name'; handle: string }

export interface NameStore {
  readonly kind: 'memory' | 'postgres'
  /** Claims `handle` for `subject`. Atomic: two claims of one name never both succeed. */
  claim(handle: string, subject: string): Promise<ClaimResult>
  isTaken(handle: string): Promise<boolean>
  nameOf(subject: string): Promise<string | null>
  /** The subject that owns `handle`, or null. */
  ownerOf(handle: string): Promise<string | null>
}

/** For tests and local development: names live as long as the process. */
export class MemoryNameStore implements NameStore {
  readonly kind = 'memory'
  private readonly bySubject = new Map<string, string>()
  private readonly owners = new Map<string, string>()

  async claim(handle: string, subject: string): Promise<ClaimResult> {
    const own = this.bySubject.get(subject)
    if (own) return own === handle ? { status: 'already_yours', handle } : { status: 'key_has_name', handle: own }
    if (this.owners.has(handle)) return { status: 'taken' }
    this.owners.set(handle, subject)
    this.bySubject.set(subject, handle)
    return { status: 'claimed', handle }
  }

  async isTaken(handle: string): Promise<boolean> {
    return this.owners.has(handle)
  }

  async nameOf(subject: string): Promise<string | null> {
    return this.bySubject.get(subject) ?? null
  }

  async ownerOf(handle: string): Promise<string | null> {
    return this.owners.get(handle) ?? null
  }
}

/**
 * The registry in Postgres (table `edge.names`, outside the schemas the data API exposes),
 * reached through the transaction pooler: no prepared statements, one connection per instance.
 */
export function createPostgresNameStore(databaseUrl: string): NameStore {
  const sql = postgres(databaseUrl, {
    connect_timeout: 10,
    idle_timeout: 20,
    max: 1,
    prepare: false,
    ssl: 'require',
  })
  return {
    kind: 'postgres',
    async claim(handle, subject) {
      const inserted = await sql`
        insert into edge.names (handle, owner_subject) values (${handle}, ${subject})
        on conflict do nothing returning handle`
      if (inserted.length > 0) return { status: 'claimed', handle }
      const rows = await sql<{ handle: string; owner_subject: string }[]>`
        select handle, owner_subject from edge.names where handle = ${handle} or owner_subject = ${subject}`
      const own = rows.find((row) => row.owner_subject === subject)
      if (own)
        return own.handle === handle
          ? { status: 'already_yours', handle }
          : { status: 'key_has_name', handle: own.handle }
      return { status: 'taken' }
    },
    async isTaken(handle) {
      const rows = await sql`select 1 from edge.names where handle = ${handle}`
      return rows.length > 0
    },
    async nameOf(subject) {
      const rows = await sql<{ handle: string }[]>`select handle from edge.names where owner_subject = ${subject}`
      return rows[0]?.handle ?? null
    },
    async ownerOf(handle) {
      const rows = await sql<{ owner_subject: string }[]>`
        select owner_subject from edge.names where handle = ${handle}`
      return rows[0]?.owner_subject ?? null
    },
  }
}
