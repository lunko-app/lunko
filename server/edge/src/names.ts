// The registry of @names. A name is latin a–z, digits and `_`, 4–20 characters, which keeps out
// look-alike letters; the display name can be in any language and never reaches Edge. One name
// per key, first come first served. The reserve (src/reserve.ts) is kept back from the first day.
//
// One registry serves the app and the site: a name reserved on the site with a Name Key is owned
// by that key's subject (`n1_…` or `p1_…`) until it moves to a device key (`k1_…`). A name that
// differs from a taken one only by `0`/`o`, `1`/`l`/`i` or `_` is a look-alike and is refused.
//
// The registry stores the name, the key's subject and the time of the claim: no phone number,
// no wallet address, no messaging inbox. Finding someone by name is not offered here.
//
// A deleted account's name is held for a while (src/accounts.ts): only its folded form stays, and a
// held form answers `taken` to a claim or a reservation of the name or of a look-alike of it.

import { HttpError } from './http.ts'
import { connect, type Database } from './postgres.ts'

export const HANDLE_PATTERN = /^[a-z0-9_]{4,20}$/

/** The form of a name with its look-alike letters folded: `0`→`o`, `1` and `i`→`l`, no `_`. */
export function skeleton(handle: string): string {
  return handle.replace(/0/g, 'o').replace(/[1i]/g, 'l').replace(/_/g, '')
}

export type HandleRule = 'length' | 'characters' | 'start' | 'double_underscore' | 'end'

/** The normalised name, or a 400 for a name that can never exist (also used to look up old names). */
export function parseHandle(value: unknown): string {
  const handle = typeof value === 'string' ? value.trim().replace(/^@/, '').toLowerCase() : ''
  if (!HANDLE_PATTERN.test(handle)) {
    throw new HttpError(400, 'invalid_handle', 'handle: a–z, digits and _, 4–20 characters', {
      details: { rule: /^[a-z0-9_]*$/.test(handle) ? 'length' : 'characters' },
    })
  }
  return handle
}

/** The rule a new name breaks, or null. Names claimed before these rules keep working. */
export function handleRule(handle: string): HandleRule | null {
  if (!/^[a-z0-9_]*$/.test(handle)) return 'characters'
  if (handle.length < 4 || handle.length > 20) return 'length'
  if (!/^[a-z]/.test(handle)) return 'start'
  if (handle.includes('__')) return 'double_underscore'
  if (handle.endsWith('_')) return 'end'
  return null
}

/** A name that may be claimed or reserved now: the form rules, each with its own `rule`. */
export function parseNewHandle(value: unknown): string {
  const handle = typeof value === 'string' ? value.trim().replace(/^@/, '').toLowerCase() : ''
  const rule = handleRule(handle)
  if (rule) {
    throw new HttpError(400, 'invalid_handle', 'handle: a–z, digits and _, 4–20 characters, starts with a letter', {
      details: { rule },
    })
  }
  return handle
}

/** Whether a subject is a Name Key of a site reservation (secret key or passkey). */
export function isNameKeySubject(subject: string): boolean {
  return /^[np]1_/.test(subject)
}

export type ClaimResult =
  | { status: 'claimed' | 'already_yours'; handle: string }
  | { status: 'taken' }
  | { status: 'look_alike' }
  | { status: 'key_has_name'; handle: string }

export type HandleState = 'free' | 'taken' | 'look_alike'

export interface NameStore {
  readonly kind: 'memory' | 'postgres'
  /** Claims `handle` for `subject`. Atomic: two claims of one name, or of two look-alikes, never both succeed. */
  claim(handle: string, subject: string): Promise<ClaimResult>
  /** `taken` when the name exists (an app name or a reservation), `look_alike` when a look-alike does. */
  state(handle: string): Promise<HandleState>
  isTaken(handle: string): Promise<boolean>
  nameOf(subject: string): Promise<string | null>
  /** The subject that owns `handle`, or null. */
  ownerOf(handle: string): Promise<string | null>
  /**
   * The founder number a name brought from its reservation when it moved to the app, or null. Only
   * reservations use it (column `member_no` of sql/2026-12-08-name-reservations.sql).
   */
  memberNo(handle: string): Promise<number | null>
  /**
   * Whether a hold that has not ended keeps a name for the recovery key `recovery` (`r1_…`): the account
   * was deleted while it had that recovery key (src/accounts.ts). Reads the column `recovery` of
   * sql/pending/2026-12-16-devices.sql: only with `DEVICES=on`.
   */
  heldFor(recovery: string): Promise<boolean>
  /**
   * Takes `handle` back from its hold for `subject`, when the hold keeps it for the recovery key `recovery`:
   * the hold ends and the name is claimed at once. `not_held` when no such hold stands for that name.
   */
  claimHeld(handle: string, subject: string, recovery: string): Promise<'claimed' | 'not_held'>
  /** Closes the database connection, if any. */
  close?(): Promise<void>
}

/** A name as the operator panel counts it in memory (src/operator.ts). */
export interface NameEntry {
  handle: string
  /** The owner: a device key (`k1_…`) in the app, a Name Key (`n1_…`, `p1_…`) on the site. */
  subject: string
  /** The founder number a moved name brought from its reservation, or null. */
  memberNo: number | null
  /** When the name was claimed or reserved (ms since epoch); a move keeps it. */
  createdAt: number
}

/** For tests and local development: names live as long as the process. */
export class MemoryNameStore implements NameStore {
  readonly kind = 'memory'
  private readonly now: () => number
  private readonly bySubject = new Map<string, string>()
  private readonly owners = new Map<string, string>()
  private readonly skeletons = new Map<string, string>()
  private readonly members = new Map<string, number>()
  private readonly created = new Map<string, number>()
  /**
   * Held folded forms of deleted accounts' names: the time each hold ends (ms), the recovery key the account
   * had, if any, and with it the mark of the account's inbox (src/inboxes.ts, `inboxMark`), if any.
   */
  private readonly holds = new Map<string, { until: number; recovery: string | null; inbox: string | null }>()

  constructor(now: () => number = Date.now) {
    this.now = now
  }

  async claim(handle: string, subject: string): Promise<ClaimResult> {
    const own = this.bySubject.get(subject)
    if (own) return own === handle ? { status: 'already_yours', handle } : { status: 'key_has_name', handle: own }
    if (this.owners.has(handle) || this.isHeld(handle)) return { status: 'taken' }
    if (this.skeletons.has(skeleton(handle))) return { status: 'look_alike' }
    this.owners.set(handle, subject)
    this.bySubject.set(subject, handle)
    this.skeletons.set(skeleton(handle), handle)
    this.created.set(handle, this.now())
    return { status: 'claimed', handle }
  }

  /** Every name with its owner, founder number and time; for the operator panel in memory. */
  entries(): NameEntry[] {
    return [...this.owners].map(([handle, subject]) => ({
      handle,
      subject,
      memberNo: this.members.get(handle) ?? null,
      createdAt: this.created.get(handle) ?? 0,
    }))
  }

  async state(handle: string): Promise<HandleState> {
    if (this.owners.has(handle) || this.isHeld(handle)) return 'taken'
    return this.skeletons.has(skeleton(handle)) ? 'look_alike' : 'free'
  }

  async isTaken(handle: string): Promise<boolean> {
    return this.owners.has(handle)
  }

  /**
   * Moves `handle` from one subject to another, with the founder number it keeps from then on; for the
   * reservation store in memory.
   */
  reassign(handle: string, from: string, to: string, memberNo?: number): 'moved' | 'not_owner' | 'subject_has_name' {
    if (this.owners.get(handle) !== from) return 'not_owner'
    if (this.bySubject.has(to)) return 'subject_has_name'
    this.owners.set(handle, to)
    this.bySubject.delete(from)
    this.bySubject.set(to, handle)
    if (memberNo !== undefined) this.members.set(handle, memberNo)
    return 'moved'
  }

  /** Frees `handle` if `subject` owns it; for the reservation store in memory. */
  release(handle: string, subject: string): boolean {
    if (this.owners.get(handle) !== subject) return false
    this.owners.delete(handle)
    this.bySubject.delete(subject)
    this.skeletons.delete(skeleton(handle))
    this.members.delete(handle)
    this.created.delete(handle)
    return true
  }

  private isHeld(handle: string): boolean {
    const hold = this.holds.get(skeleton(handle))
    return hold !== undefined && hold.until > this.now()
  }

  async heldFor(recovery: string): Promise<boolean> {
    for (const hold of this.holds.values()) if (hold.recovery === recovery && hold.until > this.now()) return true
    return false
  }

  /** The inbox mark of the hold that keeps `handle` for `recovery`, or null (account return in memory). */
  holdMark(handle: string, recovery: string): string | null {
    const hold = this.holds.get(skeleton(handle))
    return hold && hold.recovery === recovery && hold.until > this.now() ? hold.inbox : null
  }

  /** Whether a hold that has not ended keeps the inbox mark `mark` (inbox binding in memory). */
  marksInbox(mark: string): boolean {
    for (const hold of this.holds.values()) if (hold.inbox === mark && hold.until > this.now()) return true
    return false
  }

  async claimHeld(handle: string, subject: string, recovery: string): Promise<'claimed' | 'not_held'> {
    const hold = this.holds.get(skeleton(handle))
    if (!hold || hold.recovery !== recovery || hold.until <= this.now() || this.bySubject.has(subject)) {
      return 'not_held'
    }
    this.holds.delete(skeleton(handle))
    if ((await this.claim(handle, subject)).status === 'claimed') return 'claimed'
    // As the transaction in Postgres rolls back: the hold stands again.
    this.holds.set(skeleton(handle), hold)
    return 'not_held'
  }

  /**
   * Deletes the app name `signed` of `subject` (a device key) and holds its folded form until `until`
   * (ms), for the account's recovery key `recovery` if it had one, with the mark `inbox` of its inbox; the name,
   * or null when the key does not hold it. For account deletion in memory (src/accounts.ts).
   */
  deleteAndHold(
    subject: string,
    signed: string,
    until: number,
    recovery: string | null = null,
    inbox: string | null = null,
  ): string | null {
    const handle = this.bySubject.get(subject)
    if (handle === undefined || handle !== signed || !subject.startsWith('k1_')) return null
    this.owners.delete(handle)
    this.bySubject.delete(subject)
    this.skeletons.delete(skeleton(handle))
    this.members.delete(handle)
    this.created.delete(handle)
    this.holds.set(skeleton(handle), { until, recovery, inbox: recovery === null ? null : inbox })
    return handle
  }

  /** Ends the holds whose time has passed; how many ended. */
  endHolds(): number {
    let ended = 0
    for (const [form, { until }] of this.holds) {
      if (until < this.now()) {
        this.holds.delete(form)
        ended += 1
      }
    }
    return ended
  }

  async nameOf(subject: string): Promise<string | null> {
    return this.bySubject.get(subject) ?? null
  }

  async ownerOf(handle: string): Promise<string | null> {
    return this.owners.get(handle) ?? null
  }

  async memberNo(handle: string): Promise<number | null> {
    return this.members.get(handle) ?? null
  }
}

/**
 * The registry in Postgres (table `edge.names`, outside the schemas the data API exposes),
 * reached through the transaction pooler: no prepared statements, one connection per instance.
 */
export function createPostgresNameStore(databaseUrl: Database | string, now: () => number = Date.now): NameStore {
  const sql = connect(databaseUrl)
  return {
    kind: 'postgres',
    async claim(handle, subject) {
      // A held form (a deleted account's name, src/accounts.ts) is not claimed: it answers `taken`.
      const inserted = await sql`
        insert into edge.names (handle, owner_subject)
        select ${handle}, ${subject}
        where not exists (
          select 1 from edge.name_holds where skeleton = ${skeleton(handle)} and held_until > ${new Date(now())})
        on conflict do nothing returning handle`
      if (inserted.length > 0) return { status: 'claimed', handle }
      const rows = await sql<{ handle: string; owner_subject: string }[]>`
        select handle, owner_subject from edge.names
        where handle = ${handle} or owner_subject = ${subject} or skeleton = ${skeleton(handle)}`
      const own = rows.find((row) => row.owner_subject === subject)
      if (own)
        return own.handle === handle
          ? { status: 'already_yours', handle }
          : { status: 'key_has_name', handle: own.handle }
      if (rows.some((row) => row.handle === handle)) return { status: 'taken' }
      // No look-alike row: the form is held.
      return rows.length > 0 ? { status: 'look_alike' } : { status: 'taken' }
    },
    async state(handle) {
      const rows = await sql<{ handle: string }[]>`
        select handle from edge.names where handle = ${handle} or skeleton = ${skeleton(handle)}`
      if (rows.some((row) => row.handle === handle)) return 'taken'
      if (rows.length > 0) return 'look_alike'
      const held = await sql`
        select 1 from edge.name_holds where skeleton = ${skeleton(handle)} and held_until > ${new Date(now())}`
      return held.length > 0 ? 'taken' : 'free'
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
    async memberNo(handle) {
      const rows = await sql<{ member_no: string | number | null }[]>`
        select member_no from edge.names where handle = ${handle}`
      const value = rows[0]?.member_no
      return value === undefined || value === null ? null : Number(value)
    },
    async heldFor(recovery) {
      const rows = await sql`
        select 1 from edge.name_holds where recovery = ${recovery} and held_until > ${new Date(now())}`
      return rows.length > 0
    },
    async claimHeld(handle, subject, recovery) {
      return (await sql.begin(async (tx) => {
        // The hold ends only for its own recovery key; the name goes to the new device in the same step.
        const ended = await tx`
          delete from edge.name_holds
          where skeleton = ${skeleton(handle)} and recovery = ${recovery} and held_until > ${new Date(now())}
          returning 1`
        if (ended.length === 0) return 'not_held'
        const inserted = await tx`
          insert into edge.names (handle, owner_subject) values (${handle}, ${subject})
          on conflict do nothing returning handle`
        if (inserted.length === 0) throw new Error('the name of a hold was taken while it was held')
        return 'claimed'
      })) as 'claimed' | 'not_held'
    },
    async close() {
      await sql.end({ timeout: 5 })
    },
  }
}
