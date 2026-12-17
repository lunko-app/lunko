import type { WakeStore } from './notification-signal.ts'
import { connect, type Database } from './postgres.ts'

export interface WakeRegistry extends WakeStore {
  put(subject: string, route: string, key: Buffer, token: string): Promise<boolean>
  drop(subject: string): Promise<void>
  sweep(): Promise<number>
}

export function postgresWakes(database: Database | string) {
  const sql = connect(database)
  const store: WakeRegistry = {
    async put(subject, route, key, token) {
      return sql.begin(async (tx) => {
        // Serialize with revocation. The trigger removes the row if revocation follows us.
        const device =
          await tx`select subject from edge.devices where subject=${subject} and revoked_at is null for update`
        if (!device.length) return false
        await tx`insert into edge.wake_devices(subject, route, verification_key, installation)
                 values (${subject},${route},${key},${token})
                 on conflict(subject) do update set route=excluded.route,
                   verification_key=excluded.verification_key, installation=excluded.installation, renewed_at=now()`
        return true
      })
    },
    async drop(subject) {
      await sql`delete from edge.wake_devices where subject=${subject}`
    },
    async verificationKey(route) {
      const [found] = await sql`select w.verification_key from edge.wake_devices w
        join edge.devices d using(subject) where w.route=${route} and d.revoked_at is null
        and w.renewed_at > now() - interval '90 days'`
      return found ? Buffer.from(found.verification_key) : null
    },
    async claim(route, key, digest, until) {
      // Compare the key again in the same statement that consumes the delivery.
      // A different route, an expired installation or a repeated id returns nothing.
      const [found] = await sql`with current_device as (
        select w.route,w.installation from edge.wake_devices w join edge.devices d using(subject)
        where w.route=${route} and w.verification_key=${Buffer.from(key)}
          and d.revoked_at is null and w.renewed_at > now() - interval '90 days'
          and ${until} > now() for share of w
      ), taken as (
        insert into edge.wake_seen(digest,route,expires_at)
        select ${digest},route,${until} from current_device on conflict do nothing returning route
      ) select installation from current_device join taken using(route)`
      return found?.installation ?? null
    },
    async release(digest) {
      await sql`delete from edge.wake_seen where digest=${digest}`
    },
    async forget(route, installation) {
      // A phone that renewed with a new installation keeps its registration.
      await sql`delete from edge.wake_devices where route=${route} and installation=${installation}`
    },
    async sweep() {
      await sql`delete from edge.wake_seen where expires_at <= now()`
      return (await sql`delete from edge.wake_devices where renewed_at <= now() - interval '90 days'`).count
    },
  }
  return { ...store, close: () => sql.end({ timeout: 3 }) }
}
