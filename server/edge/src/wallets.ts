// Wallet bindings: which Solana address an account (a device key's subject) proved it holds with
// a SIWS signature, and whether the account chose to show its Seeker badge (H-07). One account,
// one address; binding another address clears the badge. One Genesis Token shows a badge on one
// account only, so the mint is unique (FINANCE "Перевірений запит", item 3).
//
// The address is never listed by name: Edge answers only "is this address the one @name bound?"
// to someone who already holds the address from a request (IDENTITY "Прив'язка гаманця", step 5).
// Spent sign-in nonces are kept until they expire, plus a few minutes (PRIVACY): a nonce replayed at the
// very moment it expires still finds itself spent. Edge's clock decides, never the database's.

import postgres from 'postgres'
import { SPENT_GRACE_MS } from './reservations.ts'

export interface WalletBinding {
  address: string
  boundAt: string
  /** The Genesis Token mint behind a shown badge; null while the badge is hidden. */
  sgtMint: string | null
}

export type ShowBadgeResult = 'shown' | 'mint_in_use' | 'no_binding'

export interface WalletStore {
  readonly kind: 'memory' | 'postgres'
  /** Spends a sign-in nonce; false when it was spent before. */
  spendNonce(nonce: string, expiresAt: number): Promise<boolean>
  bind(subject: string, address: string): Promise<WalletBinding>
  unbind(subject: string): Promise<boolean>
  get(subject: string): Promise<WalletBinding | null>
  showBadge(subject: string, mint: string): Promise<ShowBadgeResult>
  hideBadge(subject: string): Promise<void>
  /** Ends the database connection (tests and shutdown). */
  close?(): Promise<void>
}

/** For tests and local development: bindings live as long as the process. */
export class MemoryWalletStore implements WalletStore {
  readonly kind = 'memory'
  private readonly nonces = new Map<string, number>()
  private readonly bindings = new Map<string, WalletBinding>()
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

  async bind(subject: string, address: string): Promise<WalletBinding> {
    const earlier = this.bindings.get(subject)
    const binding = {
      address,
      boundAt: new Date(this.now()).toISOString(),
      sgtMint: earlier?.address === address ? earlier.sgtMint : null,
    }
    this.bindings.set(subject, binding)
    return { ...binding }
  }

  async unbind(subject: string): Promise<boolean> {
    return this.bindings.delete(subject)
  }

  async get(subject: string): Promise<WalletBinding | null> {
    const binding = this.bindings.get(subject)
    return binding ? { ...binding } : null
  }

  async showBadge(subject: string, mint: string): Promise<ShowBadgeResult> {
    const binding = this.bindings.get(subject)
    if (!binding) return 'no_binding'
    for (const [other, candidate] of this.bindings) {
      if (other !== subject && candidate.sgtMint === mint) return 'mint_in_use'
    }
    binding.sgtMint = mint
    return 'shown'
  }

  async hideBadge(subject: string): Promise<void> {
    const binding = this.bindings.get(subject)
    if (binding) binding.sgtMint = null
  }

  /** Every account with a linked wallet and whether it shows a Seeker badge, never the address; for the operator panel in memory. */
  entries(): { subject: string; seeker: boolean }[] {
    return [...this.bindings].map(([subject, binding]) => ({ subject, seeker: binding.sgtMint !== null }))
  }
}

const UNIQUE_VIOLATION = '23505'

/**
 * Bindings in Postgres (tables `edge.wallets` and `edge.wallet_nonces`, outside the schemas the
 * data API exposes), reached through the transaction pooler like the name registry.
 */
export function createPostgresWalletStore(databaseUrl: string, now: () => number = Date.now): WalletStore {
  const sql = postgres(databaseUrl, {
    connect_timeout: 10,
    idle_timeout: 20,
    max: 1,
    prepare: false,
    ssl: 'require',
  })
  type Row = { address: string; bound_at: Date; sgt_mint: string | null }
  const toBinding = (row: Row): WalletBinding => ({
    address: row.address,
    boundAt: row.bound_at.toISOString(),
    sgtMint: row.sgt_mint,
  })
  return {
    kind: 'postgres',
    async spendNonce(nonce, expiresAt) {
      await sql`delete from edge.wallet_nonces where expires_at < ${new Date(now() - SPENT_GRACE_MS)}`
      const rows = await sql`
        insert into edge.wallet_nonces (nonce, expires_at) values (${nonce}, ${new Date(expiresAt)})
        on conflict do nothing returning nonce`
      return rows.length > 0
    },
    async bind(subject, address) {
      const rows = await sql<Row[]>`
        insert into edge.wallets (owner_subject, address) values (${subject}, ${address})
        on conflict (owner_subject) do update set
          address = excluded.address,
          bound_at = now(),
          sgt_mint = case when edge.wallets.address = excluded.address then edge.wallets.sgt_mint end
        returning address, bound_at, sgt_mint`
      return toBinding(rows[0] as Row)
    },
    async unbind(subject) {
      const rows = await sql`delete from edge.wallets where owner_subject = ${subject} returning 1`
      return rows.length > 0
    },
    async get(subject) {
      const rows = await sql<Row[]>`
        select address, bound_at, sgt_mint from edge.wallets where owner_subject = ${subject}`
      return rows[0] ? toBinding(rows[0]) : null
    },
    async showBadge(subject, mint) {
      try {
        const rows = await sql`
          update edge.wallets set sgt_mint = ${mint} where owner_subject = ${subject} returning 1`
        return rows.length > 0 ? 'shown' : 'no_binding'
      } catch (error) {
        if ((error as { code?: string }).code === UNIQUE_VIOLATION) return 'mint_in_use'
        throw error
      }
    },
    async hideBadge(subject) {
      await sql`update edge.wallets set sgt_mint = null where owner_subject = ${subject}`
    },
    async close() {
      await sql.end({ timeout: 5 })
    },
  }
}
