// Inbox bindings: the XMTP inbox an account (a device key's subject) proved it holds, with the same
// phone's device key and messaging identity key signing one text (src/xmtp-identity.ts). One binding
// per account, and so per @name. A new inbox of the same account replaces the old one (a reinstall
// makes a new identity key); an inbox bound to another account
// is refused. Only the account that holds the name can bind or rebind it.
//
// Edge answers only "is this inbox @name's?", and only to an account that asks with its own device key:
// never "whose is this inbox?", never a list. In Postgres a binding goes with its name. Spent binding
// challenges are kept until they expire, plus a few minutes, as wallet sign-ins are.

import { createHash } from 'node:crypto'

import { connect, type Database } from './postgres.ts'
import { SPENT_GRACE_MS } from './reservations.ts'

/**
 * The mark Edge keeps of a deleted account's inbox, in place of the inbox id itself: SHA-256 of a fixed line, a
 * new line and the id. The hold keeps it with the recovery key, so that this key alone binds the same inbox again
 * and nobody else binds it meanwhile (src/accounts.ts).
 */
export function inboxMark(inboxId: string): string {
  return createHash('sha256').update(`LUNKO held inbox v1\n${inboxId}`, 'utf8').digest('hex')
}

export interface InboxBinding {
  inboxId: string
  boundAt: string
}

/** The binding as it stands now: the same inbox bound again keeps the time it was first bound. */
export type BindInboxResult = { status: 'bound'; binding: InboxBinding } | { status: 'taken' }

export interface InboxStore {
  readonly kind: 'memory' | 'postgres'
  /** Spends a device challenge used for a binding; false when it was spent before. */
  spendNonce(nonce: string, expiresAt: number): Promise<boolean>
  /** Binds `inboxId` to `subject`, in place of its earlier inbox; `taken` when another account holds it. */
  bind(subject: string, inboxId: string): Promise<BindInboxResult>
  get(subject: string): Promise<InboxBinding | null>
  /** Ends the database connection (tests and shutdown). */
  close?(): Promise<void>
}

/** For tests and local development: bindings live as long as the process. */
export class MemoryInboxStore implements InboxStore {
  readonly kind = 'memory'
  private readonly nonces = new Map<string, number>()
  private readonly bySubject = new Map<string, InboxBinding>()
  private readonly owners = new Map<string, string>()
  private readonly now: () => number

  constructor(now: () => number = Date.now) {
    this.now = now
  }

  async spendNonce(nonce: string, expiresAt: number): Promise<boolean> {
    for (const [spent, expiry] of this.nonces) if (expiry + SPENT_GRACE_MS < this.now()) this.nonces.delete(spent)
    if (this.nonces.has(nonce)) return false
    this.nonces.set(nonce, expiresAt)
    return true
  }

  async bind(subject: string, inboxId: string): Promise<BindInboxResult> {
    const owner = this.owners.get(inboxId)
    if (owner !== undefined && owner !== subject) return { status: 'taken' }
    const earlier = this.bySubject.get(subject)
    if (earlier?.inboxId === inboxId) return { status: 'bound', binding: { ...earlier } }
    if (earlier) this.owners.delete(earlier.inboxId)
    const binding = { inboxId, boundAt: new Date(this.now()).toISOString() }
    this.bySubject.set(subject, binding)
    this.owners.set(inboxId, subject)
    return { status: 'bound', binding: { ...binding } }
  }

  async get(subject: string): Promise<InboxBinding | null> {
    const binding = this.bySubject.get(subject)
    return binding ? { ...binding } : null
  }

  /** How many accounts have an inbox bound; for the operator panel in memory. */
  count(): number {
    return this.bySubject.size
  }

  /** The account an inbox is bound to, or null; Edge's own lookups only (a report names its sender by inbox). */
  ownerOf(inboxId: string): string | null {
    return this.owners.get(inboxId) ?? null
  }

  /** Drops the binding of `subject`; in Postgres it goes with the name (account deletion in memory). */
  unbindAll(subject: string): void {
    const binding = this.bySubject.get(subject)
    if (!binding) return
    this.bySubject.delete(subject)
    this.owners.delete(binding.inboxId)
  }
}

const UNIQUE_VIOLATION = '23505'

/**
 * Bindings in Postgres (tables `edge.inboxes` and `edge.inbox_nonces`, outside the schemas the data
 * API exposes), reached through the transaction pooler like the name registry.
 */
export function createPostgresInboxStore(databaseUrl: Database | string, now: () => number = Date.now): InboxStore {
  const sql = connect(databaseUrl)
  type Row = { inbox_id: string; bound_at: Date }
  const toBinding = (row: Row): InboxBinding => ({ inboxId: row.inbox_id, boundAt: row.bound_at.toISOString() })
  return {
    kind: 'postgres',
    async spendNonce(nonce, expiresAt) {
      await sql`delete from edge.inbox_nonces where expires_at < ${new Date(now() - SPENT_GRACE_MS)}`
      const rows = await sql`
        insert into edge.inbox_nonces (nonce, expires_at) values (${nonce}, ${new Date(expiresAt)})
        on conflict do nothing returning nonce`
      return rows.length > 0
    },
    async bind(subject, inboxId) {
      try {
        // A new inbox replaces the account's old one; the same inbox again keeps its time. An inbox
        // another account holds breaks the unique key, on insert and on update alike.
        const rows = await sql<Row[]>`
          insert into edge.inboxes (owner_subject, inbox_id) values (${subject}, ${inboxId})
          on conflict (owner_subject) do update set
            inbox_id = excluded.inbox_id,
            bound_at = case when edge.inboxes.inbox_id = excluded.inbox_id then edge.inboxes.bound_at else now() end
          returning inbox_id, bound_at`
        return { status: 'bound', binding: toBinding(rows[0] as Row) }
      } catch (error) {
        if ((error as { code?: string }).code === UNIQUE_VIOLATION) return { status: 'taken' }
        throw error
      }
    },
    async get(subject) {
      const rows = await sql<Row[]>`select inbox_id, bound_at from edge.inboxes where owner_subject = ${subject}`
      return rows[0] ? toBinding(rows[0]) : null
    },
    async close() {
      await sql.end({ timeout: 5 })
    },
  }
}
