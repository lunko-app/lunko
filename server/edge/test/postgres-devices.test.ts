// Devices and the recovery key against a real database: the store of src/devices.ts, account deletion with
// devices, the recovery key a hold keeps, and the row-level policies of sql/pending/2026-12-16-devices.sql.
// Runs only when EDGE_TEST_DATABASE_URL points at a local database with every migration applied, as the
// `lunko_edge` role; never against a live one.

import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { after, before, describe, it } from 'node:test'

import postgres from 'postgres'

import { postgresWakes } from '../src/notification-store.ts'
import { createPostgresAccountStore, type AccountStore } from '../src/accounts.ts'
import {
  createPostgresDeviceStore,
  MAX_ACTIVE_DEVICES,
  MAX_DEVICE_ROWS,
  MAX_LIVE_OFFERS,
  OFFER_TTL_MS,
  type DeviceStore,
} from '../src/devices.ts'
import { createPostgresInboxStore, inboxMark, type BindInboxResult, type InboxStore } from '../src/inboxes.ts'
import { createPostgresNameStore, type NameStore, skeleton } from '../src/names.ts'

const url = process.env.EDGE_TEST_DATABASE_URL ?? ''

function isLocal(value: string): boolean {
  try {
    return ['127.0.0.1', 'localhost', '[::1]'].includes(new URL(value).hostname)
  } catch {
    return false
  }
}

const skip = !url
  ? 'set EDGE_TEST_DATABASE_URL to a local database with the migrations applied'
  : !isLocal(url)
    ? 'EDGE_TEST_DATABASE_URL must point at a local database'
    : false
if (skip && process.env.EDGE_TEST_REQUIRE_DATABASE === '1') throw new Error(`the database suite cannot run: ${skip}`)

const deviceSubject = () => `k1_${randomBytes(24).toString('base64url')}`
const recoverySubject = () => `r1_${randomBytes(24).toString('base64url')}`
const handle = () => `q${randomBytes(5).toString('hex')}`
const mac = () => randomBytes(32).toString('hex')
const identitySignature = () => randomBytes(65).toString('hex')
const inboxId = () => randomBytes(32).toString('hex')

describe('Postgres: devices and the recovery key', { skip }, () => {
  let names: NameStore
  let inboxes: InboxStore
  let devices: DeviceStore
  let accounts: AccountStore
  let raw: postgres.Sql

  /** An account with a @name and a recovery key: its subject, name and recovery key's subject. */
  async function account() {
    const subject = deviceSubject()
    const name = handle()
    assert.equal((await names.claim(name, subject)).status, 'claimed')
    const recovery = recoverySubject()
    assert.equal(await devices.setRecovery({ account: subject, recovery, device: subject, next: null }), 'set')
    return { name, recovery, subject }
  }

  before(async () => {
    names = createPostgresNameStore(url)
    inboxes = createPostgresInboxStore(url)
    devices = createPostgresDeviceStore(url)
    accounts = createPostgresAccountStore(url, Date.now, { devices })
    raw = postgres(url, { max: 1, prepare: false, ssl: 'require' })
    const [role] = await raw<{ user: string }[]>`select current_user as user`
    assert.equal(role?.user, 'lunko_edge', 'the test connects as the role Edge uses')
  })

  after(async () => {
    for (const store of [names, inboxes, devices, accounts]) await store?.close?.()
    await raw?.end({ timeout: 5 })
  })

  it('claims one signed wakeup across instances and invalidates the route when a device is revoked', async () => {
    const one = postgresWakes(url),
      two = postgresWakes(url)
    try {
      const { subject } = await account()
      const route = mac(),
        key = randomBytes(32),
        token = mac(),
        digest = mac()
      assert.equal(await one.put(subject, route, key, token), true)
      assert.deepEqual(await two.verificationKey(route), key)
      const until = new Date(Date.now() + 60000)
      assert.equal(await one.claim(route, randomBytes(32), digest, until), null)
      assert.equal(await one.claim(route, key, digest, new Date(0)), null)
      const taken = await Promise.all([one.claim(route, key, digest, until), two.claim(route, key, digest, until)])
      assert.equal(taken.filter((t) => t === token).length, 1)
      assert.equal(taken.filter((t) => t === null).length, 1)
      // A signal Google did not take: the same delivery can be claimed again, once.
      await two.release(digest)
      assert.equal(await one.claim(route, key, digest, until), token)
      assert.equal(await two.claim(route, key, digest, until), null)
      // Google no longer knows the installation: a renewed one stays, the one Google named goes.
      await one.forget(route, mac())
      assert.deepEqual(await two.verificationKey(route), key)
      await one.forget(route, token)
      assert.equal(await two.verificationKey(route), null)
      assert.equal((await raw`select 1 from edge.wake_seen where route=${route}`).length, 0)
      assert.equal(await one.put(subject, route, key, token), true)
      await one.drop(subject)
      assert.equal(await two.verificationKey(route), null)
      await one.put(subject, route, key, token)
      await raw`update edge.wake_devices set renewed_at=now()-interval '91 days' where subject=${subject}`
      assert.equal(await two.verificationKey(route), null)
      assert.ok((await one.sweep()) >= 1)
      await one.put(subject, route, key, token)
      assert.deepEqual(await devices.revoke(subject, [subject]), [subject])
      assert.equal(await two.verificationKey(route), null)
      assert.equal(await one.claim(route, key, mac(), until), null)
      assert.equal(await two.put(subject, route, key, token), false)
      assert.equal((await raw`select 1 from edge.wake_devices where subject=${subject}`).length, 0)
    } finally {
      await one.close()
      await two.close()
    }
  })

  it('sets a recovery key once per account, and one recovery key holds one account', async () => {
    const olena = await account()
    assert.deepEqual(await devices.accountOf(olena.subject), { status: 'active', account: olena.subject })
    assert.equal(await devices.recoveryOf(olena.subject), olena.recovery)
    assert.equal(await devices.accountByRecovery(olena.recovery), olena.subject)
    assert.equal(
      await devices.setRecovery({
        account: olena.subject,
        recovery: recoverySubject(),
        device: olena.subject,
        next: null,
      }),
      'exists',
    )
    const other = deviceSubject()
    assert.equal(
      await devices.setRecovery({ account: other, recovery: olena.recovery, device: other, next: null }),
      'taken',
    )
    assert.deepEqual(
      (await devices.list(olena.subject)).map((device) => [device.subject, device.via, device.revokedAt]),
      [[olena.subject, 'first', null]],
    )
  })

  it('moves an account of an old code: the old key is revoked, the next key acts for the account', async () => {
    const subject = deviceSubject()
    const next = deviceSubject()
    assert.equal((await names.claim(handle(), subject)).status, 'claimed')
    assert.equal(
      await devices.setRecovery({ account: subject, recovery: recoverySubject(), device: subject, next }),
      'set',
    )
    assert.deepEqual(await devices.accountOf(subject), { status: 'revoked' })
    assert.deepEqual(await devices.accountOf(next), { status: 'active', account: subject })
    const listed = await devices.list(subject)
    assert.deepEqual(
      listed.map((device) => [device.via, device.revokedAt !== null]),
      [
        ['first', true],
        ['move', false],
      ],
    )
    // A key that is already listed somewhere cannot be the next key of another move.
    const another = deviceSubject()
    assert.equal(
      await devices.setRecovery({ account: another, recovery: recoverySubject(), device: another, next }),
      'next_taken',
    )
  })

  /** A device added by QR: the offer, then the new device's answer. */
  async function byQr(account: string, device: string) {
    assert.equal(await devices.putOffer(account, device, { text: 'inbox text', mac: mac() }), 'stored')
    return (await devices.answerOffer(device, identitySignature())).status
  }

  it('keeps the devices table in use: every read goes to it', async () => {
    assert.equal(await devices.inUse(), true)
  })

  it(`adds by QR up to ${MAX_ACTIVE_DEVICES} active devices, by the recovery key past them; a revoked key never comes back`, async () => {
    const olena = await account()
    const added: string[] = []
    for (let count = 1; count < MAX_ACTIVE_DEVICES; count += 1) {
      const device = deviceSubject()
      assert.equal(await devices.addDevice(olena.subject, device), 'added')
      added.push(device)
    }
    assert.equal(await byQr(olena.subject, deviceSubject()), 'too_many')
    // A stolen phone may have linked the others: the recovery key gets its person in all the same.
    assert.equal(await devices.addDevice(olena.subject, deviceSubject()), 'added')
    assert.equal(await devices.addDevice(olena.subject, added[0]!), 'already')
    const marta = await account()
    assert.equal(await devices.addDevice(marta.subject, added[0]!), 'elsewhere')
    assert.deepEqual((await devices.revoke(olena.subject, [added[0]!, added[1]!])).sort(), [added[0], added[1]].sort())
    assert.deepEqual(await devices.revoke(olena.subject, [added[0]!]), [], 'revoking twice changes nothing')
    assert.deepEqual(await devices.revoke(marta.subject, [added[2]!]), [], "another account's device is not revoked")
    assert.deepEqual(await devices.accountOf(added[0]!), { status: 'revoked' })
    assert.equal(await devices.addDevice(olena.subject, added[0]!), 'revoked')
    assert.equal(await byQr(olena.subject, deviceSubject()), 'added', 'revoked devices free places for a QR')
  })

  it(`keeps a QR to ${MAX_DEVICE_ROWS} devices in all, revoked ones too; the recovery key adds past that`, async () => {
    const olena = await account()
    // The first device and 255 more, each revoked at once: 256 rows, one of them active.
    for (let count = 1; count < MAX_DEVICE_ROWS; count += 1) {
      const device = deviceSubject()
      assert.equal(await devices.addDevice(olena.subject, device), 'added')
      await devices.revoke(olena.subject, [device])
    }
    assert.equal(await byQr(olena.subject, deviceSubject()), 'too_many')
    assert.equal(await devices.addDevice(olena.subject, deviceSubject()), 'added')
  })

  it('lets Edge revoke a device once and change nothing else of it', async () => {
    const olena = await account()
    const device = deviceSubject()
    await devices.addDevice(olena.subject, device)
    await devices.revoke(olena.subject, [device])
    const back = await raw`update edge.devices set revoked_at = null where subject = ${device} returning subject`
    assert.equal(back.length, 0, 'a revoked row is out of reach of an update')
    await assert.rejects(
      raw`update edge.devices set added_via = 'qr' where subject = ${olena.subject}`,
      /permission denied/,
    )
    await assert.rejects(
      raw`update edge.devices set account = ${deviceSubject()} where subject = ${olena.subject}`,
      /permission denied/,
    )
    await assert.rejects(raw`delete from edge.devices where subject = ${device}`, /permission denied/)
    assert.deepEqual(await devices.accountOf(device), { status: 'revoked' })
  })

  it('keeps an offer for two minutes and adds the new device once it answers', async () => {
    const olena = await account()
    const laptop = deviceSubject()
    const text = `inbox text ${randomBytes(8).toString('hex')}`
    const tag = mac()
    assert.equal(await devices.putOffer(olena.subject, laptop, { text, mac: tag }), 'stored')
    const offer = await devices.offerFor(laptop)
    assert.equal(offer?.account, olena.subject)
    assert.equal(offer?.text, text)
    assert.equal(offer?.mac, tag)
    assert.equal(offer?.identitySignature, null)
    const signature = identitySignature()
    assert.deepEqual(await devices.answerOffer(laptop, signature), { status: 'added' })
    assert.deepEqual(await devices.answerOffer(laptop, signature), { status: 'already' })
    assert.deepEqual(await devices.answerOffer(laptop, identitySignature()), { status: 'expired' })
    assert.equal((await devices.offerFor(laptop))?.identitySignature, signature)
    assert.deepEqual(await devices.accountOf(laptop), { status: 'active', account: olena.subject })

    // A join that the inbox never finished is tried again: a new offer to the same key, its answer kept as well.
    const again = `inbox text ${randomBytes(8).toString('hex')}`
    assert.equal(await devices.putOffer(olena.subject, laptop, { text: again, mac: tag }), 'stored')
    assert.equal((await devices.offerFor(laptop))?.identitySignature, null)
    const second = identitySignature()
    assert.deepEqual(await devices.answerOffer(laptop, second), { status: 'already' })
    assert.equal((await devices.offerFor(laptop))?.identitySignature, second)
    assert.equal((await devices.list(olena.subject)).filter((device) => device.subject === laptop).length, 1)
    // Another account's key, or a revoked one, never takes an offer.
    const other = await account()
    assert.equal(await devices.putOffer(other.subject, laptop, { text, mac: tag }), 'listed')
    await devices.revoke(olena.subject, [laptop])
    assert.equal(await devices.putOffer(olena.subject, laptop, { text, mac: tag }), 'listed')

    // An account without a recovery key offers nothing; a device another account offered is busy.
    assert.equal(await devices.putOffer(deviceSubject(), deviceSubject(), { text, mac: tag }), 'no_recovery')
    const marta = await account()
    const tablet = deviceSubject()
    assert.equal(await devices.putOffer(marta.subject, tablet, { text, mac: tag }), 'stored')
    assert.equal(await devices.putOffer(olena.subject, tablet, { text, mac: tag }), 'busy')
    for (let count = 1; count < MAX_LIVE_OFFERS; count += 1) {
      assert.equal(await devices.putOffer(marta.subject, deviceSubject(), { text, mac: tag }), 'stored')
    }
    assert.equal(await devices.putOffer(marta.subject, deviceSubject(), { text, mac: tag }), 'too_many')

    // Two minutes later the offer is gone: a store whose clock runs ahead sees none, and its sweep deletes it.
    const later = createPostgresDeviceStore(url, () => Date.now() + OFFER_TTL_MS + 1_000)
    try {
      assert.equal(await later.offerFor(tablet), null)
      assert.deepEqual(await later.answerOffer(tablet, identitySignature()), { status: 'expired' })
      assert.ok((await later.sweepOffers()) >= MAX_LIVE_OFFERS)
      assert.equal((await raw`select 1 from edge.device_offers where device = ${tablet}`).length, 0)
    } finally {
      await later.close?.()
    }
  })

  it('replaces a recovery key only from the one it replaces, and says so again when asked again', async () => {
    const olena = await account()
    const marta = await account()
    const fresh = recoverySubject()
    assert.equal(await devices.replaceRecovery(olena.subject, recoverySubject(), fresh), 'not_yours')
    assert.equal(await devices.replaceRecovery(olena.subject, olena.recovery, marta.recovery), 'taken')
    assert.equal(await devices.replaceRecovery(olena.subject, olena.recovery, fresh), 'replaced')
    assert.equal(await devices.replaceRecovery(olena.subject, olena.recovery, fresh), 'replaced', 'asked again')
    assert.equal(await devices.replaceRecovery(olena.subject, olena.recovery, recoverySubject()), 'not_yours')
    assert.equal(await devices.accountByRecovery(olena.recovery), null)
    assert.equal(await devices.accountByRecovery(fresh), olena.subject)
  })

  it('deletes the devices and the recovery key with the account, and the hold keeps the recovery key', async () => {
    const olena = await account()
    const phone = deviceSubject()
    await devices.addDevice(olena.subject, phone)
    await devices.putOffer(olena.subject, deviceSubject(), { text: 'inbox text', mac: mac() })
    await inboxes.bind(olena.subject, randomBytes(32).toString('hex'))
    assert.equal(await accounts.delete(olena.subject, olena.name), olena.name)
    assert.equal(await devices.recoveryOf(olena.subject), null)
    assert.equal(await devices.accountByRecovery(olena.recovery), null)
    assert.equal((await raw`select 1 from edge.devices where account = ${olena.subject}`).length, 0)
    assert.equal((await raw`select 1 from edge.device_offers where account = ${olena.subject}`).length, 0)
    const [hold] = await raw<{ recovery: string | null }[]>`
      select recovery from edge.name_holds where skeleton = ${skeleton(olena.name)}`
    assert.equal(hold?.recovery, olena.recovery)
    // The phone of the deleted account holds nothing now.
    assert.deepEqual(await devices.accountOf(phone), { status: 'active', account: phone })
    assert.equal(await names.nameOf(phone), null)

    assert.equal(await names.heldFor(olena.recovery), true)
    assert.equal(await names.heldFor(recoverySubject()), false)
    const fresh = deviceSubject()
    assert.equal(await names.claimHeld(olena.name, fresh, recoverySubject()), 'not_held', 'another recovery key')
    assert.equal(await names.claimHeld(handle(), fresh, olena.recovery), 'not_held', 'another name')
    assert.equal(await names.claimHeld(olena.name, fresh, olena.recovery), 'claimed')
    assert.equal(await names.nameOf(fresh), olena.name)
    assert.equal((await raw`select 1 from edge.name_holds where skeleton = ${skeleton(olena.name)}`).length, 0)
    assert.equal(await names.claimHeld(olena.name, deviceSubject(), olena.recovery), 'not_held', 'only once')
  })

  it('keeps the inbox mark with the hold, takes it back with the name in one step, and drops it at the bind', async () => {
    const olena = await account()
    const inbox = inboxId()
    assert.equal((await accounts.bindInbox(olena.subject, inbox)).status, 'bound')
    assert.equal(await accounts.delete(olena.subject, olena.name), olena.name)
    const markOfHold = async () =>
      (
        await raw<{ inbox_mark: string | null }[]>`
          select inbox_mark from edge.name_holds where skeleton = ${skeleton(olena.name)}`
      )[0]?.inbox_mark
    assert.equal(await markOfHold(), inboxMark(inbox))
    // Nobody else binds the inbox while the hold keeps its mark.
    const other = deviceSubject()
    assert.equal((await names.claim(handle(), other)).status, 'claimed')
    assert.deepEqual(await accounts.bindInbox(other, inbox), { status: 'taken' })

    assert.equal(await accounts.restore(olena.name, deviceSubject(), recoverySubject()), 'not_held', 'another key')
    const phone = deviceSubject()
    assert.equal(await accounts.restore(olena.name, phone, olena.recovery), 'restored')
    assert.equal(await names.nameOf(phone), olena.name)
    assert.equal(await devices.accountByRecovery(olena.recovery), phone)
    assert.deepEqual(await devices.accountOf(phone), { status: 'active', account: phone })
    assert.equal(await devices.inboxMarkOf(phone), inboxMark(inbox))
    assert.equal(await accounts.restore(olena.name, deviceSubject(), olena.recovery), 'not_held', 'only once')
    assert.deepEqual(await accounts.bindInbox(other, inbox), { status: 'taken' }, 'the mark came back with the name')

    // Deleted again before the bind: the mark goes to the new hold.
    assert.equal(await accounts.delete(phone, olena.name), olena.name)
    assert.equal(await markOfHold(), inboxMark(inbox))
    const back = deviceSubject()
    assert.equal(await accounts.restore(olena.name, back, olena.recovery), 'restored')
    assert.equal((await accounts.bindInbox(back, inbox)).status, 'bound')
    assert.equal(await devices.inboxMarkOf(back), null, 'the binding drops the mark')
    assert.deepEqual(await accounts.bindInbox(other, inbox), { status: 'taken' })
    // A mark only beside a recovery key.
    await assert.rejects(
      raw`insert into edge.name_holds (skeleton, held_until, inbox_mark)
          values (${skeleton(handle())}, ${new Date(Date.now() + 60_000)}, ${inboxMark(inboxId())})`,
      /name_holds_inbox_mark_recovery/,
    )
  })

  it('returns a hold without an inbox mark as before, and a return asked twice adds nothing twice', async () => {
    // A hold left before the mark existed, or by an account whose inbox was never bound: a recovery key, no mark.
    const name = handle()
    const recovery = recoverySubject()
    await raw`
      insert into edge.name_holds (skeleton, held_until, recovery)
      values (${skeleton(name)}, ${new Date(Date.now() + 86_400_000)}, ${recovery})`
    const phone = deviceSubject()
    assert.equal(await accounts.restore(name, phone, recovery), 'restored')
    assert.equal(await accounts.restore(name, phone, recovery), 'not_held', 'asked twice')
    assert.equal(await names.nameOf(phone), name)
    assert.equal(await devices.inboxMarkOf(phone), null)
    assert.equal((await raw`select 1 from edge.recovery_keys where recovery = ${recovery}`).length, 1)
    assert.equal((await raw`select 1 from edge.devices where account = ${phone}`).length, 1)
    // No mark keeps any inbox from anyone: the phone binds whatever inbox the route lets it bind.
    assert.equal((await accounts.bindInbox(phone, inboxId())).status, 'bound')
  })

  it('keeps the inbox from a binding that waited for the deletion holding its row', async () => {
    const olena = await account()
    const inbox = inboxId()
    assert.equal((await accounts.bindInbox(olena.subject, inbox)).status, 'bound')
    const thief = deviceSubject()
    assert.equal((await names.claim(handle(), thief)).status, 'claimed')
    const watch = postgres(url, { max: 1, prepare: false, ssl: 'require' })
    let binding: Promise<BindInboxResult> | undefined
    const form = skeleton(olena.name)
    try {
      await raw.begin(async (tx) => {
        // The deletion's own steps, held open: the hold with the mark, then the name, and the binding with it.
        await tx`
          insert into edge.name_holds (skeleton, held_until, recovery, inbox_mark)
          values (${form}, ${new Date(Date.now() + 86_400_000)}, ${olena.recovery}, ${inboxMark(inbox)})`
        await tx`delete from edge.recovery_keys where account = ${olena.subject}`
        await tx`delete from edge.names where owner_subject = ${olena.subject}`
        binding = accounts.bindInbox(thief, inbox)
        // The binding waits on the inbox's row, which the deletion holds, before the deletion ends.
        const until = Date.now() + 5_000
        for (;;) {
          const [waiting] = await watch<{ n: number }[]>`select count(*)::int as n from pg_locks where not granted`
          if ((waiting?.n ?? 0) > 0) break
          if (Date.now() > until) throw new Error('the binding never waited for the deletion')
          await new Promise((resolve) => setTimeout(resolve, 20))
        }
      })
      assert.deepEqual(await binding, { status: 'taken' })
      assert.equal(await inboxes.get(thief), null)
    } finally {
      await binding?.catch(() => undefined)
      await watch.end({ timeout: 5 })
      // A running hold left behind would count in the other files' checks of the holds Edge may end.
      await raw`delete from edge.name_holds where skeleton = ${form}`
    }
  })

  it('ends a hold before its time only for its recovery key', async () => {
    const plain = deviceSubject()
    const name = handle()
    await names.claim(name, plain)
    assert.equal(await accounts.delete(plain, name), name)
    const [hold] = await raw<{ recovery: string | null }[]>`
      select recovery from edge.name_holds where skeleton = ${skeleton(name)}`
    assert.equal(hold?.recovery, null)
    assert.equal(
      (await raw`delete from edge.name_holds where skeleton = ${skeleton(name)} returning skeleton`).length,
      0,
      'a hold without a recovery key ends only once its time has passed',
    )
  })

  it('has no column for a device name, a phone number, an address or a key itself', async () => {
    const rows = await raw<{ table_name: string; column_name: string }[]>`
      select table_name, column_name from information_schema.columns
      where table_schema = 'edge' and table_name in ('recovery_keys', 'devices', 'device_offers')
      order by table_name, ordinal_position`
    assert.deepEqual(
      rows.map((row) => `${row.table_name}.${row.column_name}`),
      [
        'device_offers.device',
        'device_offers.account',
        'device_offers.text',
        'device_offers.mac',
        'device_offers.identity_signature',
        'device_offers.expires_at',
        'devices.subject',
        'devices.account',
        'devices.added_at',
        'devices.added_via',
        'devices.revoked_at',
        'recovery_keys.account',
        'recovery_keys.recovery',
        'recovery_keys.set_at',
        'recovery_keys.inbox_mark',
      ],
    )
  })
})
