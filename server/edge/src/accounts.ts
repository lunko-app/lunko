// Deleting an account. The device key that holds a @name asks for it; Edge then removes, at once and
// together, the @name, the inbox binding that goes with it and the wallet binding. Nothing of the
// account stays in the registry but the name's folded form (src/names.ts, `skeleton`), held so that
// nobody can take the name, or a look-alike of it, and pass for the person who left. When the hold
// ends the name is free again.
//
// The XMTP identity log is not ours to delete, and messages
// already on other people's phones stay there; the phone wipes its own keys and database itself.
//
// Where the registry keeps devices (src/devices.ts), whatever `DEVICES` says, the account's devices and its
// recovery key go too, and the hold keeps the recovery key's subject: that key alone takes the name back
// from the hold on a new phone, even after someone else deleted the account (src/device-routes.ts,
// `/account/restore`). With it the hold keeps the mark of the account's inbox (src/inboxes.ts, `inboxMark`):
// the return takes the mark to the account again, the recovery key binds that same inbox, though its own
// identity did not make it (an account moved from 1.1.1–1.2.0, a replaced key), and while the mark stands no
// other account binds that inbox — not even a thief who kept the inbox's first identity key and took a new
// @name.

import { MemoryDeviceStore, type DeviceStore } from './devices.ts'
import { inboxMark, MemoryInboxStore, type BindInboxResult, type InboxStore } from './inboxes.ts'
import { MemoryFindableStore, type FindableStore } from './name-lookup.ts'
import { MemoryNameStore, skeleton, type NameStore } from './names.ts'
import { connect, type Database } from './postgres.ts'
import { MemoryWalletStore, type WalletStore } from './wallets.ts'

const DAY_MS = 86_400_000

/**
 * How long a deleted account's @name stays held from others. This constant is the only source of the period.
 */
export const NAME_HOLD_MS = 180 * DAY_MS

export interface AccountStore {
  readonly kind: 'memory' | 'postgres'
  /**
   * Deletes the account of `subject` (a device key's subject) whose @name is `handle`, the name the
   * person signed: the name, held until NAME_HOLD_MS from now, its inbox binding and its wallet binding.
   * The name that was deleted, or null when the key does not hold `handle` (nothing to delete, deleted
   * before, or another name).
   */
  delete(subject: string, handle: string): Promise<string | null>
  /**
   * Takes `handle` back from the hold that keeps it for the recovery key `recovery`, for the new device
   * `device`, in one step: the name, the same recovery key with `device` as the account's first device, and the
   * hold's inbox mark. `not_held` when no hold that has not ended keeps that name for that key.
   */
  restore(handle: string, device: string, recovery: string): Promise<'restored' | 'not_held'>
  /**
   * Binds `inboxId` to the account `subject`, as the inbox store does, unless a hold or another account's
   * recovery key keeps the inbox's mark (`taken`); a binding drops the account's own mark. The caller has
   * checked that the inbox is the account's.
   */
  bindInbox(subject: string, inboxId: string): Promise<BindInboxResult>
  /** Ends the holds whose time has passed; how many ended. */
  endHolds(): Promise<number>
  close?(): Promise<void>
}

/** For tests and local development: the same memory stores Edge runs with. */
export class MemoryAccountStore implements AccountStore {
  readonly kind = 'memory'
  private readonly names: MemoryNameStore
  private readonly wallets: MemoryWalletStore
  private readonly inboxes: MemoryInboxStore
  private readonly findable: MemoryFindableStore | undefined
  private readonly devices: MemoryDeviceStore | undefined
  private readonly now: () => number

  constructor(
    stores: {
      names: MemoryNameStore
      wallets: MemoryWalletStore
      inboxes: MemoryInboxStore
      findable?: MemoryFindableStore
      devices?: MemoryDeviceStore
    },
    now: () => number,
  ) {
    this.names = stores.names
    this.wallets = stores.wallets
    this.inboxes = stores.inboxes
    this.findable = stores.findable
    this.devices = stores.devices
    this.now = now
  }

  async delete(subject: string, signed: string): Promise<string | null> {
    const recovery = (await this.devices?.recoveryOf(subject)) ?? null
    // The inbox the account has bound, or else the one its recovery key took back and has not bound again yet.
    const bound = await this.inboxes.get(subject)
    const mark = bound ? inboxMark(bound.inboxId) : ((await this.devices?.inboxMarkOf(subject)) ?? null)
    const handle = this.names.deleteAndHold(subject, signed, this.now() + NAME_HOLD_MS, recovery, mark)
    if (handle === null) return null
    this.devices?.forget(subject)
    this.inboxes.unbindAll(subject)
    this.findable?.forget(subject)
    await this.wallets.unbind(subject)
    return handle
  }

  async restore(handle: string, device: string, recovery: string): Promise<'restored' | 'not_held'> {
    if (!this.devices) throw new Error('a return needs the device store')
    const mark = this.names.holdMark(handle, recovery)
    if ((await this.names.claimHeld(handle, device, recovery)) === 'not_held') return 'not_held'
    const set = await this.devices.setRecovery({ account: device, recovery, device, next: null })
    if (set !== 'set') throw new Error(`the recovery key of a held name could not be set again: ${set}`)
    this.devices.markInbox(device, mark)
    return 'restored'
  }

  async bindInbox(subject: string, inboxId: string): Promise<BindInboxResult> {
    // One synchronous step in memory: the marks are read and the binding made with nothing between them.
    const mark = inboxMark(inboxId)
    const holder = this.devices?.markHolder(mark) ?? null
    if (this.names.marksInbox(mark) || (holder !== null && holder !== subject)) return { status: 'taken' }
    const result = await this.inboxes.bind(subject, inboxId)
    if (result.status === 'bound') this.devices?.markInbox(subject, null)
    return result
  }

  async endHolds(): Promise<number> {
    return this.names.endHolds()
  }
}

/** A binding that a hold or another account's recovery key keeps from this account: the transaction rolls back. */
class MarkedInbox extends Error {}

const UNIQUE_VIOLATION = '23505'

/**
 * Account deletion in Postgres: one transaction over `edge.names`, `edge.name_holds` and
 * `edge.wallets`; the inbox binding and the search switch go with the name (`on delete cascade`). The row-level policies
 * of sql/2026-12-10-account-deletion-and-reports.sql let Edge delete an app name only while its hold
 * exists, and end a hold only once its time has passed. Where `devices` keeps devices, the recovery key
 * goes too, its devices and offers with it (`on delete cascade`), and the hold keeps the recovery key's
 * subject.
 */
export function createPostgresAccountStore(
  databaseUrl: Database | string,
  now: () => number = Date.now,
  options: { devices?: DeviceStore } = {},
): AccountStore {
  const sql = connect(databaseUrl)
  return {
    kind: 'postgres',
    async delete(subject, signed) {
      const withDevices = options.devices ? await options.devices.inUse() : false
      return (await sql.begin(async (tx) => {
        // No `for update` here: under row-level security it would also need the update policy, which
        // never lets Edge touch an app name. The delete below locks the row; a second deletion of the
        // same account waits for the first on the hold's key and then finds the name gone. Only the
        // name the person signed goes.
        const rows = await tx<{ handle: string; skeleton: string }[]>`
          select handle, skeleton from edge.names
          where owner_subject = ${subject} and handle = ${signed} and owner_subject ~ '^k1_'`
        const row = rows[0]
        if (!row) return null
        // A hold of the same form that ran out but was not swept yet makes way for the new one.
        await tx`delete from edge.name_holds where skeleton = ${row.skeleton} and held_until < ${new Date(now())}`
        if (withDevices) {
          const keys = await tx<{ recovery: string; inbox_mark: string | null }[]>`
            select recovery, inbox_mark from edge.recovery_keys where account = ${subject}`
          const key = keys[0]
          // Read before the name goes, and the binding with it: the inbox the account has bound, or else the one
          // its recovery key took back and has not bound again yet. Only an account with a recovery key leaves one.
          const bound = await tx<{ inbox_id: string }[]>`
            select inbox_id from edge.inboxes where owner_subject = ${subject}`
          const mark = key === undefined ? null : bound[0] ? inboxMark(bound[0].inbox_id) : key.inbox_mark
          await tx`
            insert into edge.name_holds (skeleton, held_until, recovery, inbox_mark)
            values (${row.skeleton}, ${new Date(now() + NAME_HOLD_MS)}, ${key?.recovery ?? null}, ${mark})
            on conflict (skeleton) do nothing`
          await tx`delete from edge.recovery_keys where account = ${subject}`
        } else {
          await tx`
            insert into edge.name_holds (skeleton, held_until)
            values (${row.skeleton}, ${new Date(now() + NAME_HOLD_MS)})
            on conflict (skeleton) do nothing`
        }
        await tx`delete from edge.wallets where owner_subject = ${subject}`
        const gone = await tx`
          delete from edge.names where handle = ${row.handle} and owner_subject = ${subject} returning handle`
        if (gone.length > 0) return row.handle
        const kept = await tx`select 1 from edge.names where handle = ${row.handle} and owner_subject = ${subject}`
        // Deleted meanwhile by the same account's other request: nothing left to do.
        if (kept.length === 0) return null
        throw new Error('the registry kept the name')
      })) as string | null
    },
    async restore(handle, device, recovery) {
      return (await sql.begin(async (tx) => {
        // The hold ends only for its own recovery key; the name, the key and the inbox mark go to the new device
        // in the same step, so a break leaves either all of it or none.
        const ended = await tx<{ inbox_mark: string | null }[]>`
          delete from edge.name_holds
          where skeleton = ${skeleton(handle)} and recovery = ${recovery} and held_until > ${new Date(now())}
          returning inbox_mark`
        const hold = ended[0]
        if (!hold) return 'not_held'
        const at = new Date(now())
        const named = await tx`
          insert into edge.names (handle, owner_subject) values (${handle}, ${device})
          on conflict do nothing returning handle`
        if (named.length === 0) throw new Error('the name of a hold was taken while it was held')
        await tx`
          insert into edge.recovery_keys (account, recovery, set_at, inbox_mark)
          values (${device}, ${recovery}, ${at}, ${hold.inbox_mark})`
        await tx`
          insert into edge.devices (subject, account, added_at, added_via) values (${device}, ${device}, ${at}, 'first')`
        return 'restored'
      })) as 'restored' | 'not_held'
    },
    async bindInbox(subject, inboxId) {
      const withDevices = options.devices ? await options.devices.inUse() : false
      type Row = { inbox_id: string; bound_at: Date }
      try {
        const row = (await sql.begin(async (tx) => {
          // As src/inboxes.ts binds: a new inbox replaces the account's old one, the same one keeps its time.
          const rows = await tx<Row[]>`
            insert into edge.inboxes (owner_subject, inbox_id) values (${subject}, ${inboxId})
            on conflict (owner_subject) do update set
              inbox_id = excluded.inbox_id,
              bound_at = case when edge.inboxes.inbox_id = excluded.inbox_id then edge.inboxes.bound_at else now() end
            returning inbox_id, bound_at`
          if (withDevices) {
            // After the insert: one that waited for a deletion holding this inbox's row sees the hold it left.
            const mark = inboxMark(inboxId)
            const kept = await tx`
              select 1 from edge.name_holds where inbox_mark = ${mark} and held_until > ${new Date(now())}
              union all
              select 1 from edge.recovery_keys where inbox_mark = ${mark} and account <> ${subject}
              limit 1`
            if (kept.length > 0) throw new MarkedInbox()
            await tx`update edge.recovery_keys set inbox_mark = null where account = ${subject} and inbox_mark is not null`
          }
          return rows[0] as Row
        })) as Row
        return { status: 'bound', binding: { inboxId: row.inbox_id, boundAt: row.bound_at.toISOString() } }
      } catch (error) {
        if (error instanceof MarkedInbox || (error as { code?: string }).code === UNIQUE_VIOLATION) {
          return { status: 'taken' }
        }
        throw error
      }
    },
    async endHolds() {
      const rows = await sql`delete from edge.name_holds where held_until < ${new Date(now())} returning 1`
      return rows.length
    },
    async close() {
      await sql.end({ timeout: 5 })
    },
  }
}

/** Account deletion over the stores Edge runs with: in Postgres the same database, in memory the same stores. */
export function createAccountStore(
  database: Database | undefined,
  stores: {
    names: NameStore
    wallets: WalletStore
    inboxes: InboxStore
    findable?: FindableStore
    /** The account's devices and recovery key go with it, wherever the registry keeps them. */
    devices?: DeviceStore
  },
  now: () => number,
): AccountStore {
  if (database && stores.names.kind === 'postgres') {
    return createPostgresAccountStore(database, now, stores.devices ? { devices: stores.devices } : {})
  }
  const { names, wallets, inboxes } = stores
  if (names instanceof MemoryNameStore && wallets instanceof MemoryWalletStore && inboxes instanceof MemoryInboxStore) {
    const findable = stores.findable instanceof MemoryFindableStore ? stores.findable : undefined
    const devices = stores.devices instanceof MemoryDeviceStore ? stores.devices : undefined
    return new MemoryAccountStore({ devices, findable, inboxes, names, wallets }, now)
  }
  throw new Error('account deletion runs over the stores Edge runs with: all in memory or all in Postgres')
}
