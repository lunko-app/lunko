// The devices of an account and its recovery key.
//
// Until an account sets a recovery key, its one device key is the account: the key's subject (`k1_…`) is
// the `owner_subject` every other table keeps, as before. Setting the recovery key lists the account's
// devices here: each device key's subject maps to the account it acts for, and the account stays the
// subject of its first device key. Every route turns a device key into its account through `accountOf`
// first (src/app.ts, `deviceAccount`): a key revoked by the recovery key, the old key after the move to a
// recovery key, and a device that left get `401 device_revoked` everywhere. A revoked key never comes back.
//
// A new device joins by the recovery key (`code`) or by a QR from a device of the account (`qr`). For the
// QR, a device of the account leaves the new device an offer: the text the new device is to sign for the
// inbox and its HMAC on the QR's one-time secret, which Edge never sees; the new device answers with its
// identity signature, and that answer adds it. An offer lives OFFER_TTL_MS. The text and the signature are
// public in the inbox's identity log anyway.
//
// Edge keeps subjects and times only: no device names (each device keeps its own), no recovery code, and
// the recovery key only as the subject of its public key (`r1_…`, src/auth.ts).
//
// `DEVICES` opens and closes the routes that change devices (src/device-routes.ts). What is listed here
// holds whatever it says: with the switch off, a revoked key stays revoked, a moved account keeps acting
// through its new key, and the recovery key still guards the inbox binding. Only a registry without these
// tables (the migration not applied, or rolled back) answers as if no account listed any device.

import type postgres from 'postgres'

import { connect, type Database } from './postgres.ts'

/** How long an offer for a new device stands: as long as the QR it answers. */
export const OFFER_TTL_MS = 120_000
/**
 * Active devices a QR may bring an account to: the messaging network's own default limit of installations.
 * The recovery key adds a device past this limit and the next one: a stolen phone that linked devices up to
 * them never locks its person out, and the new device then revokes the others.
 */
export const MAX_ACTIVE_DEVICES = 10
/** Devices, revoked ones too, a QR may bring an account to: the identity log takes 256 changes in all. */
export const MAX_DEVICE_ROWS = 256
/** Offers one account may have standing at once. */
export const MAX_LIVE_OFFERS = 3

/** How a device joined its account: the first device, the move from an old code, the recovery key, a QR. */
export type DeviceVia = 'first' | 'move' | 'code' | 'qr'

export interface Device {
  /** The subject of the device key. */
  subject: string
  addedAt: string
  via: DeviceVia
  revokedAt: string | null
}

/** The account a device key acts for; `revoked` once the key was revoked. */
export type DeviceAccount = { status: 'active'; account: string } | { status: 'revoked' }

export type SetRecoveryResult = 'set' | 'exists' | 'taken' | 'next_taken'
export type ReplaceRecoveryResult = 'replaced' | 'not_yours' | 'taken'
export type AddDeviceResult = 'added' | 'already' | 'revoked' | 'elsewhere' | 'too_many'

export interface DeviceOffer {
  account: string
  text: string
  mac: string
  expiresAt: number
  /** The new device's answer, once it came. */
  identitySignature: string | null
}

export type PutOfferResult = 'stored' | 'no_recovery' | 'listed' | 'busy' | 'too_many'
export type AnswerOfferResult = { status: 'added' } | { status: 'expired' } | { status: AddDeviceResult }

export interface DeviceStore {
  readonly kind: 'memory' | 'postgres'
  /**
   * Whether the registry keeps devices at all: false while sql/pending/2026-12-16-devices.sql is not
   * applied, and then `accountOf` and `recoveryOf` answer as if no account listed any device.
   */
  inUse(): Promise<boolean>
  /** The account `device` acts for: the device itself while no account lists it. */
  accountOf(device: string): Promise<DeviceAccount>
  /** The subject of the account's recovery key, or null before one is set. */
  recoveryOf(account: string): Promise<string | null>
  /** The account whose recovery key has this subject, or null. */
  accountByRecovery(recovery: string): Promise<string | null>
  /**
   * Sets the first recovery key of `account`, whose one device key is `device`: the device stays, or, with
   * `next`, the device is revoked and `next` takes its place (the move from a code of 1.1.1–1.2.0). `exists`
   * when the account has a recovery key already, `taken` when another account holds this one, `next_taken`
   * when `next` is listed already.
   */
  setRecovery(input: {
    account: string
    recovery: string
    device: string
    next: string | null
  }): Promise<SetRecoveryResult>
  /**
   * The mark of the inbox the account's recovery key took back from a hold and has not bound again yet
   * (src/accounts.ts, `restore`), or null: SHA-256 of a fixed line and the inbox id (src/inboxes.ts, `inboxMark`).
   */
  inboxMarkOf(account: string): Promise<string | null>
  /** Replaces the account's recovery key `from` with `to`; `replaced` again once `to` is the account's. */
  replaceRecovery(account: string, from: string, to: string): Promise<ReplaceRecoveryResult>
  /** Adds `device` to `account` by the recovery key, past the limits a QR keeps (MAX_ACTIVE_DEVICES). */
  addDevice(account: string, device: string): Promise<AddDeviceResult>
  /** Revokes the account's devices among `devices`; the ones that were active until now. */
  revoke(account: string, devices: readonly string[]): Promise<string[]>
  /** The account's devices, active and revoked, oldest first. */
  list(account: string): Promise<Device[]>
  /**
   * Leaves an offer for the new device `device`; `no_recovery` while the account has no recovery key (it
   * lists no devices before), `listed` when that key is listed already, `busy` when another account has an
   * offer standing for it, `too_many` at MAX_LIVE_OFFERS.
   */
  putOffer(account: string, device: string, offer: { text: string; mac: string }): Promise<PutOfferResult>
  /** The offer standing for `device`, or null. */
  offerFor(device: string): Promise<DeviceOffer | null>
  /** The new device's answer: adds it to the offer's account, at once with the answer. */
  answerOffer(device: string, identitySignature: string): Promise<AnswerOfferResult>
  /** Deletes the offers that ran out (the sweep, every few minutes); how many went. */
  sweepOffers(): Promise<number>
  close?(): Promise<void>
}

interface MemoryAccount {
  recovery: string
  devices: Device[]
  /** The mark of the inbox this recovery key took back from a hold, until the inbox is bound again. */
  inbox: string | null
}

/** For tests and local development: everything lives as long as the process. */
export class MemoryDeviceStore implements DeviceStore {
  readonly kind = 'memory'
  private readonly accounts = new Map<string, MemoryAccount>()
  /** Device subject → the account that lists it. */
  private readonly owners = new Map<string, string>()
  private readonly offers = new Map<string, DeviceOffer>()
  private readonly now: () => number

  constructor(now: () => number = Date.now) {
    this.now = now
  }

  async inUse(): Promise<boolean> {
    return true
  }

  async accountOf(device: string): Promise<DeviceAccount> {
    const account = this.owners.get(device)
    if (account === undefined) return { status: 'active', account: device }
    const row = this.accounts.get(account)?.devices.find((item) => item.subject === device)
    return row?.revokedAt ? { status: 'revoked' } : { status: 'active', account }
  }

  async recoveryOf(account: string): Promise<string | null> {
    return this.accounts.get(account)?.recovery ?? null
  }

  async accountByRecovery(recovery: string): Promise<string | null> {
    for (const [account, entry] of this.accounts) if (entry.recovery === recovery) return account
    return null
  }

  async inboxMarkOf(account: string): Promise<string | null> {
    return this.accounts.get(account)?.inbox ?? null
  }

  /** Keeps the mark of the inbox a hold gave back with the account (account deletion and return in memory). */
  markInbox(account: string, mark: string | null): void {
    const entry = this.accounts.get(account)
    if (entry) entry.inbox = mark
  }

  /** The account whose recovery key keeps the inbox mark `mark`, or null. */
  markHolder(mark: string): string | null {
    for (const [account, entry] of this.accounts) if (entry.inbox === mark) return account
    return null
  }

  async setRecovery(input: {
    account: string
    recovery: string
    device: string
    next: string | null
  }): Promise<SetRecoveryResult> {
    if (this.accounts.has(input.account)) return 'exists'
    if ((await this.accountByRecovery(input.recovery)) !== null) return 'taken'
    if (this.owners.has(input.device)) return 'exists'
    if (input.next !== null && (this.owners.has(input.next) || input.next === input.device)) return 'next_taken'
    const at = this.stamp()
    const devices: Device[] = [{ subject: input.device, addedAt: at, via: 'first', revokedAt: input.next ? at : null }]
    if (input.next !== null) devices.push({ subject: input.next, addedAt: at, via: 'move', revokedAt: null })
    this.accounts.set(input.account, { recovery: input.recovery, devices, inbox: null })
    for (const device of devices) this.owners.set(device.subject, input.account)
    return 'set'
  }

  async replaceRecovery(account: string, from: string, to: string): Promise<ReplaceRecoveryResult> {
    const entry = this.accounts.get(account)
    // Asked again after a lost answer: the new key is the account's already.
    if (entry?.recovery === to) return 'replaced'
    if (!entry || entry.recovery !== from) return 'not_yours'
    const holder = await this.accountByRecovery(to)
    if (holder !== null && holder !== account) return 'taken'
    entry.recovery = to
    return 'replaced'
  }

  async addDevice(account: string, device: string): Promise<AddDeviceResult> {
    return this.add(account, device, 'code')
  }

  async revoke(account: string, devices: readonly string[]): Promise<string[]> {
    const entry = this.accounts.get(account)
    if (!entry) return []
    const at = this.stamp()
    const revoked: string[] = []
    for (const device of entry.devices) {
      if (devices.includes(device.subject) && device.revokedAt === null) {
        device.revokedAt = at
        revoked.push(device.subject)
      }
    }
    return revoked
  }

  async list(account: string): Promise<Device[]> {
    return (this.accounts.get(account)?.devices ?? []).map((device) => ({ ...device }))
  }

  async putOffer(account: string, device: string, offer: { text: string; mac: string }): Promise<PutOfferResult> {
    this.dropExpired()
    if (!this.accounts.has(account)) return 'no_recovery'
    // A key that is still an active device of this account may take a new offer: its earlier join stopped after
    // Edge took it and before the inbox did. A key of another account, or a revoked one, never does.
    const owner = this.owners.get(device)
    const revoked = this.accounts.get(account)?.devices.find((item) => item.subject === device)?.revokedAt
    if (owner !== undefined && (owner !== account || revoked)) return 'listed'
    const standing = this.offers.get(device)
    if (standing && standing.account !== account) return 'busy'
    const live = [...this.offers.entries()].filter(([key, item]) => item.account === account && key !== device)
    if (live.length >= MAX_LIVE_OFFERS) return 'too_many'
    this.offers.set(device, { account, ...offer, expiresAt: this.now() + OFFER_TTL_MS, identitySignature: null })
    return 'stored'
  }

  async offerFor(device: string): Promise<DeviceOffer | null> {
    const offer = this.offers.get(device)
    return offer && offer.expiresAt > this.now() ? { ...offer } : null
  }

  async answerOffer(device: string, identitySignature: string): Promise<AnswerOfferResult> {
    const offer = this.offers.get(device)
    if (!offer || offer.expiresAt <= this.now()) return { status: 'expired' }
    if (offer.identitySignature !== null) {
      return offer.identitySignature === identitySignature ? { status: 'already' } : { status: 'expired' }
    }
    // `already`: the key joined this account in an earlier offer that the inbox never finished; the answer is
    // kept all the same, so the device of the account can finish it now.
    const added = this.add(offer.account, device, 'qr')
    if (added !== 'added' && added !== 'already') return { status: added }
    offer.identitySignature = identitySignature
    return { status: added }
  }

  async sweepOffers(): Promise<number> {
    const before = this.offers.size
    this.dropExpired()
    return before - this.offers.size
  }

  /** Offers that ran out go when the next one is left, as in Postgres, and with the sweep. */
  private dropExpired(): void {
    for (const [device, offer] of this.offers) if (offer.expiresAt <= this.now()) this.offers.delete(device)
  }

  /** Forgets the account and its devices: its keys get nothing back (account deletion in memory). */
  forget(account: string): string | null {
    const entry = this.accounts.get(account)
    if (!entry) return null
    for (const device of entry.devices) this.owners.delete(device.subject)
    this.accounts.delete(account)
    for (const [device, offer] of this.offers) if (offer.account === account) this.offers.delete(device)
    return entry.recovery
  }

  private add(account: string, device: string, via: 'code' | 'qr'): AddDeviceResult {
    const owner = this.owners.get(device)
    const entry = this.accounts.get(account)
    if (owner !== undefined) {
      if (owner !== account) return 'elsewhere'
      return entry?.devices.find((item) => item.subject === device)?.revokedAt ? 'revoked' : 'already'
    }
    if (!entry) return 'elsewhere'
    if (via === 'qr') {
      const active = entry.devices.filter((item) => item.revokedAt === null).length
      if (active >= MAX_ACTIVE_DEVICES || entry.devices.length >= MAX_DEVICE_ROWS) return 'too_many'
    }
    entry.devices.push({ subject: device, addedAt: this.stamp(), via, revokedAt: null })
    this.owners.set(device, account)
    return 'added'
  }

  private stamp(): string {
    return new Date(this.now()).toISOString()
  }
}

const UNIQUE_VIOLATION = '23505'
const UNDEFINED_TABLE = '42P01'

/**
 * Devices in Postgres: `edge.recovery_keys`, `edge.devices` and `edge.device_offers`
 * (sql/pending/2026-12-16-devices.sql), outside the schemas the data API exposes. A change of an account's
 * devices first locks its recovery key's row, so two at once cannot pass the limits together. Whether the
 * tables are there is asked once per instance, so a registry without them costs one question, not one per
 * request.
 */
export function createPostgresDeviceStore(databaseUrl: Database | string, now: () => number = Date.now): DeviceStore {
  const sql = connect(databaseUrl)
  let kept: Promise<boolean> | null = null
  function inUse(): Promise<boolean> {
    if (kept === null) {
      const asked = sql<{ kept: boolean }[]>`select to_regclass('edge.devices') is not null as kept`.then(
        (rows) => rows[0]?.kept === true,
      )
      kept = asked
      // A question that failed is asked again next time, not remembered.
      asked.catch(() => {
        if (kept === asked) kept = null
      })
    }
    return kept
  }
  /** A read that runs whatever DEVICES says: `none` while the registry keeps no devices. */
  async function read<T>(none: T, query: () => Promise<T>): Promise<T> {
    if (!(await inUse())) return none
    try {
      return await query()
    } catch (error) {
      if ((error as { code?: unknown }).code !== UNDEFINED_TABLE) throw error
      // The tables went (sql/rollback) after this instance saw them: as if they had never been.
      kept = Promise.resolve(false)
      return none
    }
  }
  type DeviceRow = { subject: string; added_at: Date; added_via: DeviceVia; revoked_at: Date | null }
  type OfferRow = { account: string; text: string; mac: string; expires_at: Date; identity_signature: string | null }
  const toOffer = (row: OfferRow): DeviceOffer => ({
    account: row.account,
    text: row.text,
    mac: row.mac,
    expiresAt: row.expires_at.getTime(),
    identitySignature: row.identity_signature,
  })
  /** Adds `device` to `account` inside `tx`, which holds the account's lock. */
  async function add(
    tx: postgres.TransactionSql,
    account: string,
    device: string,
    via: 'code' | 'qr',
  ): Promise<AddDeviceResult> {
    const locked = await tx`select 1 from edge.recovery_keys where account = ${account} for update`
    if (locked.length === 0) return 'elsewhere'
    const own = await tx<{ account: string; revoked_at: Date | null }[]>`
      select account, revoked_at from edge.devices where subject = ${device}`
    if (own[0]) return own[0].account !== account ? 'elsewhere' : own[0].revoked_at ? 'revoked' : 'already'
    if (via === 'qr') {
      const [counts] = await tx<{ active: number; rows: number }[]>`
        select count(*) filter (where revoked_at is null)::int as active, count(*)::int as rows
        from edge.devices where account = ${account}`
      if ((counts?.active ?? 0) >= MAX_ACTIVE_DEVICES || (counts?.rows ?? 0) >= MAX_DEVICE_ROWS) return 'too_many'
    }
    await tx`
      insert into edge.devices (subject, account, added_at, added_via)
      values (${device}, ${account}, ${new Date(now())}, ${via})`
    return 'added'
  }

  return {
    kind: 'postgres',
    inUse,
    async accountOf(device) {
      return read<DeviceAccount>({ status: 'active', account: device }, async () => {
        const rows = await sql<{ account: string; revoked_at: Date | null }[]>`
          select account, revoked_at from edge.devices where subject = ${device}`
        const row = rows[0]
        if (!row) return { status: 'active', account: device }
        return row.revoked_at ? { status: 'revoked' } : { status: 'active', account: row.account }
      })
    },
    async recoveryOf(account) {
      return read<string | null>(null, async () => {
        const rows = await sql<{ recovery: string }[]>`
          select recovery from edge.recovery_keys where account = ${account}`
        return rows[0]?.recovery ?? null
      })
    },
    async accountByRecovery(recovery) {
      const rows = await sql<{ account: string }[]>`select account from edge.recovery_keys where recovery = ${recovery}`
      return rows[0]?.account ?? null
    },
    async inboxMarkOf(account) {
      return read<string | null>(null, async () => {
        const rows = await sql<{ inbox_mark: string | null }[]>`
          select inbox_mark from edge.recovery_keys where account = ${account}`
        return rows[0]?.inbox_mark ?? null
      })
    },
    async setRecovery({ account, recovery, device, next }) {
      if (next === device) return 'next_taken'
      try {
        return (await sql.begin(async (tx) => {
          const listed = await tx<{ subject: string }[]>`
            select subject from edge.devices where subject in ${tx(next === null ? [device] : [device, next])}`
          if (listed.some((row) => row.subject === device)) return 'exists'
          if (listed.length > 0) return 'next_taken'
          const at = new Date(now())
          const inserted = await tx`
            insert into edge.recovery_keys (account, recovery, set_at) values (${account}, ${recovery}, ${at})
            on conflict (account) do nothing returning account`
          if (inserted.length === 0) return 'exists'
          await tx`
            insert into edge.devices (subject, account, added_at, added_via, revoked_at)
            values (${device}, ${account}, ${at}, 'first', ${next === null ? null : at})`
          if (next !== null) {
            await tx`
              insert into edge.devices (subject, account, added_at, added_via)
              values (${next}, ${account}, ${at}, 'move')`
          }
          return 'set'
        })) as SetRecoveryResult
      } catch (error) {
        // Another account holds this recovery key, or another request listed a key first.
        if ((error as { code?: string; constraint_name?: string }).code === UNIQUE_VIOLATION) {
          return (error as { constraint_name?: string }).constraint_name === 'recovery_keys_recovery_key'
            ? 'taken'
            : 'next_taken'
        }
        throw error
      }
    },
    async replaceRecovery(account, from, to) {
      try {
        const rows = await sql`
          update edge.recovery_keys set recovery = ${to}, set_at = ${new Date(now())}
          where account = ${account} and recovery = ${from} returning account`
        if (rows.length > 0) return 'replaced'
        // Asked again after a lost answer: the new key is the account's already.
        const held = await sql`select 1 from edge.recovery_keys where account = ${account} and recovery = ${to}`
        return held.length > 0 ? 'replaced' : 'not_yours'
      } catch (error) {
        if ((error as { code?: string }).code === UNIQUE_VIOLATION) return 'taken'
        throw error
      }
    },
    async addDevice(account, device) {
      try {
        return (await sql.begin((tx) => add(tx, account, device, 'code'))) as AddDeviceResult
      } catch (error) {
        if ((error as { code?: string }).code === UNIQUE_VIOLATION) return 'elsewhere'
        throw error
      }
    },
    async revoke(account, devices) {
      if (devices.length === 0) return []
      const rows = await sql<{ subject: string }[]>`
        update edge.devices set revoked_at = ${new Date(now())}
        where account = ${account} and subject in ${sql(devices as string[])} and revoked_at is null
        returning subject`
      return rows.map((row) => row.subject)
    },
    async list(account) {
      const rows = await sql<DeviceRow[]>`
        select subject, added_at, added_via, revoked_at from edge.devices
        where account = ${account} order by added_at, added_via <> 'first', subject`
      return rows.map((row) => ({
        subject: row.subject,
        addedAt: row.added_at.toISOString(),
        via: row.added_via,
        revokedAt: row.revoked_at ? row.revoked_at.toISOString() : null,
      }))
    },
    async putOffer(account, device, offer) {
      return (await sql.begin(async (tx) => {
        const at = new Date(now())
        await tx`delete from edge.device_offers where expires_at <= ${at}`
        const locked = await tx`select 1 from edge.recovery_keys where account = ${account} for update`
        if (locked.length === 0) return 'no_recovery'
        // An active device of this account may take a new offer (its earlier join stopped before the inbox took
        // it); a key of another account, or a revoked one, never does.
        const listed = await tx<{ account: string; revoked_at: Date | null }[]>`
          select account, revoked_at from edge.devices where subject = ${device}`
        if (listed[0] && (listed[0].account !== account || listed[0].revoked_at !== null)) return 'listed'
        const standing = await tx<{ account: string }[]>`
          select account from edge.device_offers where device = ${device}`
        if (standing[0] && standing[0].account !== account) return 'busy'
        const [live] = await tx<{ count: number }[]>`
          select count(*)::int as count from edge.device_offers where account = ${account} and device <> ${device}`
        if ((live?.count ?? 0) >= MAX_LIVE_OFFERS) return 'too_many'
        await tx`
          insert into edge.device_offers (device, account, text, mac, expires_at)
          values (${device}, ${account}, ${offer.text}, ${offer.mac}, ${new Date(now() + OFFER_TTL_MS)})
          on conflict (device) do update set
            text = excluded.text, mac = excluded.mac, expires_at = excluded.expires_at, identity_signature = null`
        return 'stored'
      })) as PutOfferResult
    },
    async offerFor(device) {
      const rows = await sql<OfferRow[]>`
        select account, text, mac, expires_at, identity_signature from edge.device_offers
        where device = ${device} and expires_at > ${new Date(now())}`
      return rows[0] ? toOffer(rows[0]) : null
    },
    async answerOffer(device, identitySignature) {
      try {
        return (await sql.begin(async (tx) => {
          const rows = await tx<OfferRow[]>`
            select account, text, mac, expires_at, identity_signature from edge.device_offers
            where device = ${device} and expires_at > ${new Date(now())}`
          const offer = rows[0]
          if (!offer) return { status: 'expired' }
          if (offer.identity_signature !== null) {
            return { status: offer.identity_signature === identitySignature ? 'already' : 'expired' }
          }
          const added = await add(tx, offer.account, device, 'qr')
          if (added !== 'added' && added !== 'already') return { status: added }
          await tx`update edge.device_offers set identity_signature = ${identitySignature} where device = ${device}`
          return { status: added }
        })) as AnswerOfferResult
      } catch (error) {
        if ((error as { code?: string }).code === UNIQUE_VIOLATION) return { status: 'elsewhere' }
        throw error
      }
    },
    async sweepOffers() {
      const gone = await sql`delete from edge.device_offers where expires_at <= ${new Date(now())} returning device`
      return gone.length
    },
    async close() {
      await sql.end({ timeout: 5 })
    },
  }
}
