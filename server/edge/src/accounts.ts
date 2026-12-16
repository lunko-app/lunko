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
// `/account/restore`).

import { MemoryDeviceStore, type DeviceStore } from './devices.ts'
import { MemoryInboxStore, type InboxStore } from './inboxes.ts'
import { MemoryFindableStore, type FindableStore } from './name-lookup.ts'
import { MemoryNameStore, type NameStore } from './names.ts'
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
    const handle = this.names.deleteAndHold(subject, signed, this.now() + NAME_HOLD_MS, recovery)
    if (handle === null) return null
    this.devices?.forget(subject)
    this.inboxes.unbindAll(subject)
    this.findable?.forget(subject)
    await this.wallets.unbind(subject)
    return handle
  }

  async endHolds(): Promise<number> {
    return this.names.endHolds()
  }
}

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
          const keys = await tx<{ recovery: string }[]>`
            select recovery from edge.recovery_keys where account = ${subject}`
          await tx`
            insert into edge.name_holds (skeleton, held_until, recovery)
            values (${row.skeleton}, ${new Date(now() + NAME_HOLD_MS)}, ${keys[0]?.recovery ?? null})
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
