// The Postgres stores against a real database: the one registry, reservations, codes, the Seeker
// check and the row-level policies. Runs only when EDGE_TEST_DATABASE_URL points at a local
// database (127.0.0.1, localhost or ::1) with the Edge migrations applied, as the `lunko_edge`
// role; never against a live one.

import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { after, before, describe, it } from 'node:test'

import postgres from 'postgres'

import { createPostgresNameStore, type NameStore } from '../src/names.ts'
import {
  COLORS,
  createPostgresReservationStore,
  dayOf,
  newCard,
  newCode,
  OPEN_BATCH,
  passkeySubject,
  RESERVATION_TERM_MS,
  SPENT_GRACE_MS,
  type NewReservation,
  type Reservation,
  type ReservationStore,
  type SweepCounts,
} from '../src/reservations.ts'
import { createPostgresInboxStore } from '../src/inboxes.ts'
import { createPostgresOperatorStore, parseNamesQuery, type OverviewFigures } from '../src/operator.ts'
import { createPostgresWalletStore } from '../src/wallets.ts'
import { newKeys } from './fake-mainnet.ts'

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
// `npm run test:db` runs these before every deploy: there they fail rather than skip.
if (skip && process.env.EDGE_TEST_REQUIRE_DATABASE === '1') throw new Error(`the database suite cannot run: ${skip}`)

const subject = (prefix: 'k1' | 'n1' | 'p1') => `${prefix}_${randomBytes(24).toString('base64url')}`
/** A fresh name for each case, so that runs never collide. */
const handle = () => `q${randomBytes(5).toString('hex')}`
/** The same name with `_` added: a look-alike. */
const alike = (name: string) => `${name.slice(0, 4)}_${name.slice(4)}`

const reservation = (name: string, extra: Partial<NewReservation> = {}): NewReservation => ({
  handle: name,
  subject: subject('n1'),
  keyKind: 'key',
  color: 'lime',
  card: newCard(),
  referrer: null,
  network: null,
  passkey: null,
  ...extra,
})

describe('Postgres stores', { skip }, () => {
  let names: NameStore
  let store: ReservationStore
  let raw: postgres.Sql

  async function created(input: NewReservation): Promise<Reservation> {
    const result = await store.create(input)
    assert.equal(result.status, 'created')
    return (result as { reservation: Reservation }).reservation
  }

  /** A code for the reservation `mine`, as its Name Key asks for one. */
  const code = async (
    kind: 'transfer' | 'seeker' | 'telegram',
    mine: Pick<Reservation, 'handle' | 'subject'>,
    ttlMs = 120_000,
  ) => {
    const fresh = newCode()
    await store.addCode({
      codeHash: fresh.codeHash,
      watch: fresh.watch,
      kind,
      handle: mine.handle,
      subject: mine.subject,
      expiresAt: Date.now() + ttlMs,
      locale: kind === 'telegram' ? 'uk' : null,
    })
    return fresh
  }

  /** A phone scans the transfer code of `mine`. */
  const scan = (
    mine: Pick<Reservation, 'handle' | 'subject'>,
    codeHash: string,
    device: string,
    deviceTag = 'a1b2c3d4',
    on = store,
  ) => on.scan({ codeHash, subject: mine.subject, handle: mine.handle, device, deviceTag })

  /** Chats the bot holds, straight from the table. */
  const chats = async (chatId: number) =>
    Number((await raw<{ n: string }[]>`select count(*) as n from edge.telegram_waits where chat_id = ${chatId}`)[0]?.n)
  const chatId = () => 100_000 + Math.floor(Math.random() * 1e12)

  /** A reservation row written straight to the table as Edge's role, past the store's own checks. */
  async function rawReservation(row: {
    color?: string
    keyKind?: string
    passkeyId?: string | null
    passkeyKey?: Buffer | null
  }) {
    const name = handle()
    const owner = subject(row.keyKind === 'passkey' ? 'p1' : 'n1')
    await raw.begin(async (tx) => {
      await tx`insert into edge.names (handle, owner_subject) values (${name}, ${owner})`
      await tx`
        insert into edge.reservations (handle, key_subject, key_kind, color, card, passkey_id, passkey_public_key)
        values (${name}, ${owner}, ${row.keyKind ?? 'key'}, ${row.color ?? 'lime'}, ${newCard()},
          ${row.passkeyId ?? null}, ${row.passkeyKey ?? null})`
    })
  }

  before(async () => {
    names = createPostgresNameStore(url)
    store = createPostgresReservationStore(url)
    raw = postgres(url, { max: 1, prepare: false, ssl: 'require' })
    const [role] = await raw<{ user: string }[]>`select current_user as user`
    assert.equal(role?.user, 'lunko_edge', 'the test connects as the role Edge uses')
  })

  after(async () => {
    await names?.close?.()
    await store?.close?.()
    await raw?.end({ timeout: 5 })
  })

  it('keeps names and their look-alikes apart in one registry', async () => {
    const name = handle()
    const owner = subject('k1')
    assert.deepEqual(await names.claim(name, owner), { status: 'claimed', handle: name })
    assert.deepEqual(await names.claim(name, owner), { status: 'already_yours', handle: name })
    assert.deepEqual(await names.claim(handle(), owner), { status: 'key_has_name', handle: name })
    assert.deepEqual(await names.claim(name, subject('k1')), { status: 'taken' })
    assert.deepEqual(await names.claim(alike(name), subject('k1')), { status: 'look_alike' })
    assert.equal(await names.state(name), 'taken')
    assert.equal(await names.state(alike(name)), 'look_alike')
    assert.equal(await names.state(handle()), 'free')
    assert.equal(await names.ownerOf(name), owner)
  })

  it('lets only one of two look-alike reservations made at once through', async () => {
    const first = handle()
    const other = createPostgresReservationStore(url)
    try {
      const results = await Promise.all([store.create(reservation(first)), other.create(reservation(alike(first)))])
      assert.deepEqual(results.map((result) => result.status).sort(), ['created', 'look_alike'])
    } finally {
      await other.close?.()
    }
  })

  it('creates a reservation owned by its Name Key; key, name, look-alike and card stay unique', async () => {
    const name = handle()
    const key = subject('n1')
    const mine = await created(reservation(name, { subject: key, color: 'iris' }))
    assert.ok(mine.memberNo > 0)
    assert.equal(mine.color, 'iris')
    assert.equal(mine.keyKind, 'key')
    assert.equal(mine.invites, 0)
    assert.equal(mine.seekerVerifiedAt, null)
    assert.equal(await names.ownerOf(name), key)
    assert.deepEqual(await store.bySubject(key), mine)
    assert.deepEqual(await store.byHandle(name), mine)
    assert.deepEqual(await store.byCard(mine.card), mine)

    assert.deepEqual(await store.create(reservation(handle(), { subject: key })), { status: 'key_has_reservation' })
    assert.deepEqual(await store.create(reservation(name)), { status: 'taken' })
    assert.deepEqual(await store.create(reservation(alike(name))), { status: 'look_alike' })
    const lost = handle()
    assert.deepEqual(await store.create(reservation(lost, { card: mine.card })), { status: 'card_in_use' })
    assert.equal(await names.state(lost), 'free', 'a refused reservation leaves no name behind')
    // Member numbers grow and are never reused.
    const next = await created(reservation(handle()))
    assert.ok(next.memberNo > mine.memberNo)
  })

  it('keeps a passkey: its public key, its counter, one reservation per passkey', async () => {
    const id = randomBytes(16).toString('base64url')
    const publicKey = new Uint8Array(randomBytes(77))
    const mine = await created(
      reservation(handle(), {
        subject: passkeySubject(id),
        keyKind: 'passkey',
        passkey: { id, publicKey, counter: 0 },
      }),
    )
    assert.equal(mine.keyKind, 'passkey')
    const stored = await store.passkey(id)
    assert.ok(stored)
    assert.deepEqual(Buffer.from(stored.publicKey), Buffer.from(publicKey))
    assert.equal(stored.counter, 0)
    assert.equal(stored.subject, mine.subject)
    await store.setPasskeyCounter(id, 7)
    assert.equal((await store.passkey(id))?.counter, 7)
    assert.deepEqual(
      await store.create(
        reservation(handle(), { subject: subject('p1'), keyKind: 'passkey', passkey: { id, publicKey, counter: 0 } }),
      ),
      { status: 'passkey_in_use' },
    )
    assert.equal(await store.passkey(randomBytes(16).toString('base64url')), null)
  })

  it('counts invites on the card that was shared', async () => {
    const host = await created(reservation(handle()))
    await created(reservation(handle(), { referrer: host.card }))
    await created(reservation(handle(), { referrer: host.card }))
    await created(reservation(handle(), { referrer: 'Zz000000' }))
    assert.equal((await store.byCard(host.card))?.invites, 2)
  })

  it('spends single-use proofs once and counts reservations per network a day, in every bucket or in none', async () => {
    const id = randomBytes(32).toString('hex')
    assert.equal(await store.spend(id, Date.now() + 60_000), true)
    assert.equal(await store.spend(id, Date.now() + 60_000), false)
    const hash = () => randomBytes(32).toString('hex')
    const [address, net, total] = [hash(), hash(), hash()]
    const max = Number.MAX_SAFE_INTEGER
    const day = dayOf(Date.now())
    const buckets = [
      { hash: address, limit: 2 },
      { hash: net, limit: 3 },
      { hash: total, limit: max },
    ]
    assert.equal(await store.admit(buckets, day), null)
    assert.equal(await store.admit(buckets, day), null)
    assert.equal(await store.admit(buckets, day), 0, 'the address is full')
    assert.equal(await store.counted(net, day), 2, 'a refused one counts in no bucket')
    const neighbour = hash()
    const next = [{ hash: neighbour, limit: 2 }, ...buckets.slice(1)]
    assert.equal(await store.admit(next, day), null)
    assert.equal(await store.admit(next, day), 1, 'the network is full')
    assert.equal(await store.counted(neighbour, day), 1, 'rolled back with it')
    assert.equal(await store.counted(total, day), 3)
    await store.release([neighbour, net, total], day)
    await store.release([neighbour], day)
    assert.equal(await store.counted(neighbour, day), 0, 'never below zero')
    assert.equal(await store.counted(net, day), 2)
    // Counted by Edge's day: the next day starts again.
    assert.equal(await store.admit(buckets, dayOf(Date.now() + 86_400_000)), null)

    // Many at once over four connections, all sharing the day's total: exactly the limit passes, none deadlocks.
    const stores = Array.from({ length: 4 }, () => createPostgresReservationStore(url))
    try {
      const shared = [
        { hash: hash(), limit: 5 },
        { hash: hash(), limit: max },
      ]
      const results = await Promise.all(
        Array.from({ length: 16 }, (_, index) =>
          (stores[index % 4] as ReservationStore).admit([{ hash: hash(), limit: 1 }, ...shared], day),
        ),
      )
      assert.equal(results.filter((result) => result === null).length, 5)
      assert.equal(results.filter((result) => result === 1).length, 11)
      assert.equal(await store.counted((shared[0] as { hash: string }).hash, day), 5)
      assert.equal(await store.counted((shared[1] as { hash: string }).hash, day), 5)
    } finally {
      await Promise.all(stores.map((each) => each.close?.()))
    }
  })

  it('remembers a spent proof until five minutes past its expiry, by Edge’s clock', async () => {
    let clock = Date.now()
    const timed = createPostgresReservationStore(url, () => clock)
    try {
      const id = randomBytes(32).toString('hex')
      const expiresAt = clock
      // Checked as unexpired at the very instant it expires, spent, then replayed at the same instant.
      assert.equal(await timed.spend(id, expiresAt), true)
      clock += SPENT_GRACE_MS - 1000
      assert.equal(await timed.spend(randomBytes(32).toString('hex'), clock + 60_000), true, 'a sweep runs')
      assert.equal(await timed.spend(id, expiresAt), false, 'still spent inside the margin')
      clock += 2000
      assert.equal(await timed.spend(randomBytes(32).toString('hex'), clock + 60_000), true, 'a sweep runs')
      assert.equal(await timed.spend(id, expiresAt), true, 'forgotten after the margin')
    } finally {
      await timed.close?.()
    }
  })

  it('moves a name with a scanned code once the page confirms, and tells the code watcher', async () => {
    const name = handle()
    const mine = await created(reservation(name))
    const qr = await code('transfer', mine)
    const spare = await code('transfer', mine)
    const device = subject('k1')
    assert.deepEqual(await store.confirm({ subject: mine.subject, handle: name, watch: qr.watch, accept: true }), {
      status: 'not_scanned',
    })
    const scanned = await scan(mine, qr.codeHash, device)
    assert.equal(scanned.status, 'waiting')
    // Another phone cannot take the same code once one has scanned it.
    assert.deepEqual(await scan(mine, qr.codeHash, subject('k1'), '00000000'), { status: 'code_used' })
    const waiting = await store.watch(qr.watch)
    assert.equal(waiting?.deviceSubject, device)
    assert.equal(waiting?.usedAt, null)
    assert.equal(await names.ownerOf(name), mine.subject, 'nothing moves before the page confirms')
    // Only the Name Key that asked for the code confirms it.
    assert.deepEqual(await store.confirm({ subject: subject('n1'), handle: name, watch: qr.watch, accept: true }), {
      status: 'no_code',
    })

    const moved = await store.confirm({ subject: mine.subject, handle: name, watch: qr.watch, accept: true })
    assert.equal(moved.status, 'transferred')
    assert.equal((moved as { deviceTag: string }).deviceTag, 'a1b2c3d4')
    assert.equal(await names.ownerOf(name), device)
    assert.equal(await names.memberNo(name), mine.memberNo, 'the name keeps its founder number in the app')
    assert.equal(await store.bySubject(mine.subject), null)
    const watched = await store.watch(qr.watch)
    assert.ok(watched?.usedAt)
    assert.equal(watched?.deviceTag, 'a1b2c3d4')
    assert.equal(watched?.handle, null)
    assert.equal(await store.code(spare.codeHash), null, 'the other codes of the name are gone')
    // The name is in the app now: the old Name Key can neither move nor free it.
    assert.deepEqual(await store.transfer({ subject: mine.subject, device: subject('k1') }), {
      status: 'no_reservation',
    })
    assert.equal(await store.delete(mine.subject), false)
    assert.equal(await names.ownerOf(name), device)
  })

  it('moves a name with the Name Key itself, keeping its founder number', async () => {
    const mine = await created(reservation(handle()))
    const device = subject('k1')
    const moved = await store.transfer({ subject: mine.subject, device })
    assert.equal(moved.status, 'transferred')
    assert.equal(await names.ownerOf(mine.handle), device)
    assert.equal(await names.memberNo(mine.handle), mine.memberNo)
    assert.equal(await names.memberNo(handle()), null)
  })

  it('a declined code moves nothing, and no phone can use it again', async () => {
    const mine = await created(reservation(handle()))
    const qr = await code('transfer', mine)
    const device = subject('k1')
    assert.equal((await scan(mine, qr.codeHash, device)).status, 'waiting')
    assert.deepEqual(
      await store.confirm({ subject: mine.subject, handle: mine.handle, watch: qr.watch, accept: false }),
      {
        status: 'declined',
        deviceTag: 'a1b2c3d4',
      },
    )
    assert.ok((await store.watch(qr.watch))?.declinedAt)
    assert.equal(await names.ownerOf(mine.handle), mine.subject)
    assert.deepEqual(
      await store.confirm({ subject: mine.subject, handle: mine.handle, watch: qr.watch, accept: true }),
      {
        status: 'code_used',
      },
    )
    assert.deepEqual(await scan(mine, qr.codeHash, subject('k1')), { status: 'code_used' })
  })

  it('moves nothing to a device that has a name, and leaves the code unused', async () => {
    const device = subject('k1')
    await names.claim(handle(), device)
    const mine = await created(reservation(handle()))
    assert.deepEqual(await store.transfer({ subject: mine.subject, device }), { status: 'key_has_name' })
    const qr = await code('transfer', mine)
    assert.equal((await scan(mine, qr.codeHash, device)).status, 'waiting')
    assert.deepEqual(
      await store.confirm({ subject: mine.subject, handle: mine.handle, watch: qr.watch, accept: true }),
      {
        status: 'key_has_name',
      },
    )
    const left = await store.code(qr.codeHash)
    assert.equal(left?.usedAt, null)
    assert.equal(left?.handle, mine.handle)
    assert.equal(await names.ownerOf(mine.handle), mine.subject)
    assert.ok(await store.bySubject(mine.subject))
  })

  it('refuses an expired code and a code of another kind', async () => {
    const mine = await created(reservation(handle()))
    const expired = await code('transfer', mine, -1000)
    const seeker = await code('seeker', mine)
    for (const codeHash of [expired.codeHash, seeker.codeHash]) {
      assert.deepEqual(await scan(mine, codeHash, subject('k1')), { status: 'code_expired' })
    }
    assert.equal(await names.ownerOf(mine.handle), mine.subject)
  })

  it('gives a scanned code two minutes from the scan for the page to confirm', async () => {
    let clock = Date.now()
    const timed = createPostgresReservationStore(url, () => clock)
    try {
      const mine = await created(reservation(handle()))
      const qr = await code('transfer', mine, 30_000)
      clock += 20_000
      const scanned = await scan(mine, qr.codeHash, subject('k1'), 'a1b2c3d4', timed)
      assert.deepEqual(scanned, { status: 'waiting', expiresAt: clock + 120_000 })
      clock += 119_000
      assert.equal(
        (await timed.confirm({ subject: mine.subject, handle: mine.handle, watch: qr.watch, accept: false })).status,
        'declined',
      )
      const late = await code('transfer', mine, 600_000)
      assert.equal((await scan(mine, late.codeHash, subject('k1'), 'a1b2c3d4', timed)).status, 'waiting')
      clock += 121_000
      assert.deepEqual(
        await timed.confirm({ subject: mine.subject, handle: mine.handle, watch: late.watch, accept: true }),
        {
          status: 'code_expired',
        },
      )
      assert.equal(await names.ownerOf(mine.handle), mine.subject)
    } finally {
      await timed.close?.()
    }
  })

  it('decides every expiry by Edge’s clock, however far the database’s clock is off', async () => {
    const hour = 3_600_000
    const ahead = createPostgresReservationStore(url, () => Date.now() + hour)
    const behind = createPostgresReservationStore(url, () => Date.now() - hour)
    try {
      // Two minutes left by the database's clock; expired by Edge's clock, an hour ahead.
      const mine = await created(reservation(handle()))
      const fresh = await code('transfer', mine)
      assert.deepEqual(await scan(mine, fresh.codeHash, subject('k1'), '00000000', ahead), { status: 'code_expired' })
      assert.equal(await names.ownerOf(mine.handle), mine.subject)
      // Past by the database's clock, still valid by Edge's clock, an hour behind: the proof stays spent.
      const proof = randomBytes(32).toString('hex')
      assert.equal(await behind.spend(proof, Date.now() - hour / 2), true)
      assert.equal(await behind.spend(proof, Date.now() - hour / 2), false)
    } finally {
      await ahead.close?.()
      await behind.close?.()
    }
  })

  it('keeps a spent wallet sign-in nonce five minutes past its expiry, by Edge’s clock', async () => {
    // Edge's clock an hour behind the database's: the database alone would forget the nonce at once.
    let clock = Date.now() - 3_600_000
    const wallets = createPostgresWalletStore(url, () => clock)
    try {
      const nonce = `${'1'.repeat(10)}${randomBytes(32).toString('hex')}`
      const expiresAt = clock + 60_000
      assert.equal(await wallets.spendNonce(nonce, expiresAt), true)
      clock = expiresAt
      assert.equal(await wallets.spendNonce(nonce, expiresAt), false, 'at the instant it expires')
      clock = expiresAt + SPENT_GRACE_MS - 1_000
      assert.equal(await wallets.spendNonce(nonce, expiresAt), false, 'within the five minutes after')
    } finally {
      await wallets.close?.()
    }
  })

  it('lets one Genesis Token give wave 1 to one reservation, ever, and spends a Seeker code with it', async () => {
    const first = await created(reservation(handle()))
    const second = await created(reservation(handle()))
    const token = randomBytes(32).toString('hex')
    const verified = await store.verifySeeker({ subject: first.subject, tokenHashes: [token], codeHash: null })
    assert.equal(verified.status, 'verified')
    assert.ok((await store.bySubject(first.subject))?.seekerVerifiedAt)
    assert.deepEqual(
      await store.verifySeeker({
        subject: first.subject,
        tokenHashes: [randomBytes(32).toString('hex')],
        codeHash: null,
      }),
      verified,
      'a reservation that holds a token keeps it, and spends no other',
    )
    assert.deepEqual(await store.verifySeeker({ subject: second.subject, tokenHashes: [token], codeHash: null }), {
      status: 'token_in_use',
    })
    // The first reservation moves to the app: its token stays spent.
    assert.equal((await store.transfer({ subject: first.subject, device: subject('k1') })).status, 'transferred')
    const kept = await raw<
      { key_subject: string | null }[]
    >`select key_subject from edge.genesis_tokens where token_hash = ${token}`
    assert.deepEqual([...kept], [{ key_subject: null }], 'kept as a hash, tied to nobody')
    assert.deepEqual(await store.verifySeeker({ subject: second.subject, tokenHashes: [token], codeHash: null }), {
      status: 'token_in_use',
    })
    // Nor does a delete free a token.
    const third = await created(reservation(handle()))
    const fourth = await created(reservation(handle()))
    const deleted = randomBytes(32).toString('hex')
    assert.equal(
      (await store.verifySeeker({ subject: third.subject, tokenHashes: [deleted], codeHash: null })).status,
      'verified',
    )
    assert.equal(await store.delete(third.subject), true)
    const left = await raw<
      { key_subject: string | null }[]
    >`select key_subject from edge.genesis_tokens where token_hash = ${deleted}`
    assert.deepEqual([...left], [{ key_subject: null }], 'kept after a delete too')
    assert.deepEqual(await store.verifySeeker({ subject: fourth.subject, tokenHashes: [deleted], codeHash: null }), {
      status: 'token_in_use',
    })
    const qr = await code('seeker', second)
    const other = randomBytes(32).toString('hex')
    const withCode = await store.verifySeeker({
      subject: second.subject,
      tokenHashes: [token, other],
      codeHash: qr.codeHash,
    })
    assert.equal(withCode.status, 'verified')
    assert.ok((await store.code(qr.codeHash))?.usedAt)
    assert.deepEqual(
      await store.verifySeeker({ subject: second.subject, tokenHashes: [other], codeHash: qr.codeHash }),
      {
        status: 'code_used',
      },
    )
    assert.deepEqual(await store.verifySeeker({ subject: subject('n1'), tokenHashes: [other], codeHash: null }), {
      status: 'no_reservation',
    })
  })

  it('deletes a reservation: the name is free again, its codes and its Telegram chat are gone', async () => {
    const name = handle()
    const mine = await created(reservation(name))
    const qr = await code('transfer', mine)
    const link = await code('telegram', mine, 30 * 60_000)
    const chat = chatId()
    assert.equal(
      await store.telegramStart({ codeHash: link.codeHash, chatId: chat, consent: 'one-wave-message-v1' }),
      'connected',
    )
    assert.equal(await chats(chat), 1)
    assert.equal(await store.delete(mine.subject), true)
    assert.equal(await names.state(name), 'free')
    assert.equal(await store.code(qr.codeHash), null)
    assert.equal(await chats(chat), 0)
    assert.equal(await store.delete(mine.subject), false)
  })

  it('takes back an invite when the invited reservation is deleted or lapses, not when it moves', async () => {
    const host = await created(reservation(handle()))
    const deleted = await created(reservation(handle(), { referrer: host.card }))
    const moved = await created(reservation(handle(), { referrer: host.card }))
    const lapsing = await created(reservation(handle(), { referrer: host.card }))
    assert.equal((await store.byCard(host.card))?.invites, 3)
    assert.equal(await store.delete(deleted.subject), true)
    assert.equal((await store.byCard(host.card))?.invites, 2)
    assert.equal((await store.transfer({ subject: moved.subject, device: subject('k1') })).status, 'transferred')
    assert.equal((await store.byCard(host.card))?.invites, 2, 'a name moved to the app stays an invite')
    await raw`update edge.reservations set wave_opened_at = now() - interval '31 days' where key_subject = ${lapsing.subject}`
    await store.sweep({ openWave: 0, termMs: RESERVATION_TERM_MS, limit: 1_000_000 })
    assert.equal(await store.bySubject(lapsing.subject), null)
    assert.equal((await store.byCard(host.card))?.invites, 1)
    // Never below zero, even if the count was changed by hand.
    await raw`update edge.reservations set invites = 0 where card = ${host.card}`
    const last = await created(reservation(handle(), { referrer: host.card }))
    await raw`update edge.reservations set invites = 0 where card = ${host.card}`
    assert.equal(await store.delete(last.subject), true)
    assert.equal((await store.byCard(host.card))?.invites, 0)
  })

  it('notes when a reservation’s wave opened and lets it lapse 30 days later, by Edge’s clock', async () => {
    let clock = Date.now()
    const timed = createPostgresReservationStore(url, () => clock)
    try {
      const name = handle()
      const mine = await created(reservation(name))
      await timed.sweep({ openWave: 2, termMs: RESERVATION_TERM_MS, limit: 1_000_000 })
      assert.equal((await store.bySubject(mine.subject))?.waveOpenedAt, null, 'wave 3 is not open')
      await timed.sweep({ openWave: 3, termMs: RESERVATION_TERM_MS, limit: 1_000_000 })
      const opened = (await store.bySubject(mine.subject))?.waveOpenedAt
      assert.equal(opened, new Date(clock).toISOString())
      clock += RESERVATION_TERM_MS - 60_000
      await timed.sweep({ openWave: 3, termMs: RESERVATION_TERM_MS, limit: 1_000_000 })
      assert.ok(await store.bySubject(mine.subject), 'kept until the term ends')
      assert.equal((await store.bySubject(mine.subject))?.waveOpenedAt, opened, 'the start of the term never moves')
      clock += 120_000
      await timed.sweep({ openWave: 3, termMs: RESERVATION_TERM_MS, limit: 1_000_000 })
      assert.equal(await store.bySubject(mine.subject), null)
      assert.equal(await names.state(name), 'free')
    } finally {
      await timed.close?.()
    }
  })

  it('keeps a Telegram chat until its one message goes out, then forgets it', async () => {
    const mine = await created(reservation(handle()))
    const link = await code('telegram', mine, 30 * 60_000)
    const chat = chatId()
    const start = { codeHash: link.codeHash, chatId: chat, consent: 'one-wave-message-v1' }
    assert.equal(await store.telegramStart(start), 'connected')
    assert.equal(await store.telegramStart(start), 'code_used')
    assert.equal((await store.bySubject(mine.subject))?.telegram, true)
    const [row] = await raw<{ locale: string; consent: string }[]>`
      select locale, consent from edge.telegram_waits where key_subject = ${mine.subject}`
    assert.deepEqual({ ...row }, { locale: 'uk', consent: 'one-wave-message-v1' })

    const due = async (openWave: number) =>
      (await store.telegramDue({ openWave, limit: 1_000_000, staleMs: 600_000 })).due.filter(
        (wait) => wait.subject === mine.subject,
      )
    assert.deepEqual(await due(2), [], 'not before its wave opens')
    assert.deepEqual(await due(3), [{ subject: mine.subject, chatId: chat, locale: 'uk' }])
    assert.deepEqual(await due(3), [], 'claimed: no second run sends it again')
    await store.telegramRelease(mine.subject)
    assert.equal((await due(3)).length, 1, 'released: back in the queue')
    await store.telegramSent(mine.subject)
    assert.equal(await chats(chat), 0, 'after the message no chat id is left')
    assert.equal((await store.bySubject(mine.subject))?.telegram, false)
  })

  it('keeps a wave open for the Telegram message once it opened, even if the invite that opened it went away', async () => {
    const host = await created(reservation(handle()))
    const guest = await created(reservation(handle(), { referrer: host.card }))
    await store.sweep({ openWave: 2, termMs: RESERVATION_TERM_MS, limit: 1_000_000 })
    assert.notEqual((await store.bySubject(host.subject))?.waveOpenedAt, null)
    assert.equal(await store.delete(guest.subject), true)
    assert.equal((await store.byCard(host.card))?.invites, 0, 'wave 3 by its invites today')
    const link = await code('telegram', host, 30 * 60_000)
    const chat = chatId()
    assert.equal(
      await store.telegramStart({ codeHash: link.codeHash, chatId: chat, consent: 'one-wave-message-v1' }),
      'connected',
    )
    const due = await store.telegramDue({ openWave: 2, limit: 1_000_000, staleMs: 600_000 })
    assert.deepEqual(
      due.due.filter((wait) => wait.subject === host.subject),
      [{ subject: host.subject, chatId: chat, locale: 'uk' }],
    )
    await store.telegramSent(host.subject)

    // One whose wave never opened waits for its own.
    const late = await created(reservation(handle()))
    const lateLink = await code('telegram', late, 30 * 60_000)
    assert.equal(
      await store.telegramStart({ codeHash: lateLink.codeHash, chatId: chatId(), consent: 'one-wave-message-v1' }),
      'connected',
    )
    const lateDue = await store.telegramDue({ openWave: 2, limit: 1_000_000, staleMs: 600_000 })
    assert.deepEqual(
      lateDue.due.filter((wait) => wait.subject === late.subject),
      [],
    )
    await store.telegramUnlink(late.subject)
  })

  it('keeps the claim and the tries of a send in flight when the chat is linked again', async () => {
    const mine = await created(reservation(handle()))
    const start = async () => {
      const link = await code('telegram', mine, 30 * 60_000)
      assert.equal(
        await store.telegramStart({ codeHash: link.codeHash, chatId: chatId(), consent: 'one-wave-message-v1' }),
        'connected',
      )
    }
    const row = async () => ({
      ...(
        await raw<{ attempts: number; claimed: boolean }[]>`
            select attempts, claimed_at is not null as claimed from edge.telegram_waits where key_subject = ${mine.subject}`
      )[0],
    })
    const mineDue = async () =>
      (await store.telegramDue({ openWave: 3, limit: 1_000_000, staleMs: 600_000 })).due.filter(
        (wait) => wait.subject === mine.subject,
      )
    await start()
    assert.equal((await mineDue()).length, 1)
    assert.equal(await store.telegramRetry(mine.subject, 5), 'kept')
    assert.equal((await mineDue()).length, 1, 'claimed again, one try paid')
    await start()
    assert.deepEqual(await row(), { attempts: 1, claimed: true }, 'a new link keeps the claim and the try')
    assert.deepEqual(await mineDue(), [], 'no second run sends it while the first holds it')
    await store.telegramRelease(mine.subject)
    await start()
    assert.deepEqual(await row(), { attempts: 0, claimed: false }, 'not in flight: a new link starts afresh')
    await store.telegramSent(mine.subject)
  })

  it('forgets a Telegram chat at /stop, after the last failed try, and when a claim went stale', async () => {
    const link = async () => {
      const mine = await created(reservation(handle()))
      const fresh = await code('telegram', mine, 30 * 60_000)
      const chat = chatId()
      assert.equal(
        await store.telegramStart({ codeHash: fresh.codeHash, chatId: chat, consent: 'one-wave-message-v1' }),
        'connected',
      )
      return { mine, chat }
    }
    const stopped = await link()
    assert.equal(await store.telegramStop(stopped.chat), 1)
    assert.equal(await chats(stopped.chat), 0)

    const failing = await link()
    for (let attempt = 1; attempt < 3; attempt += 1)
      assert.equal(await store.telegramRetry(failing.mine.subject, 3), 'kept')
    assert.equal(await store.telegramRetry(failing.mine.subject, 3), 'dropped')
    assert.equal(await chats(failing.chat), 0)

    let clock = Date.now()
    const timed = createPostgresReservationStore(url, () => clock)
    try {
      const stale = await link()
      const claimed = await timed.telegramDue({ openWave: 3, limit: 1_000_000, staleMs: 600_000 })
      assert.ok(claimed.due.some((wait) => wait.subject === stale.mine.subject))
      clock += 600_001
      const later = await timed.telegramDue({ openWave: 3, limit: 1_000_000, staleMs: 600_000 })
      assert.ok(later.dropped >= 1)
      assert.equal(await chats(stale.chat), 0, 'at most one message: a stale claim is forgotten unsent')
    } finally {
      await timed.close?.()
    }

    const expired = await created(reservation(handle()))
    const old = await code('telegram', expired, -1000)
    assert.equal(
      await store.telegramStart({ codeHash: old.codeHash, chatId: chatId(), consent: 'one-wave-message-v1' }),
      'code_expired',
    )
    const transfer = await code('transfer', expired)
    assert.equal(
      await store.telegramStart({ codeHash: transfer.codeHash, chatId: chatId(), consent: 'one-wave-message-v1' }),
      'code_expired',
    )
  })

  it('a code that outlived its reservation does not move a later reservation of the same name', async () => {
    const name = handle()
    const first = await created(reservation(name))
    // The holder asks for a code and deletes the reservation at once: the code lands after the delete.
    assert.equal(await store.delete(first.subject), true)
    const late = await code('transfer', first)
    const second = await created(reservation(name))
    const device = subject('k1')
    // Even handed the new holder's key, as a route that trusted the name alone would, the code is not theirs.
    assert.deepEqual(await scan(second, late.codeHash, device), { status: 'code_expired' })
    assert.deepEqual(await scan(first, late.codeHash, device), { status: 'code_expired' })
    assert.equal(await names.ownerOf(name), second.subject)
    assert.equal((await store.code(late.codeHash))?.usedAt, null)
    // A Seeker code is held to the same rule.
    const seeker = await code('seeker', first)
    const token = randomBytes(32).toString('hex')
    assert.deepEqual(
      await store.verifySeeker({ subject: second.subject, tokenHashes: [token], codeHash: seeker.codeHash }),
      {
        status: 'code_expired',
      },
    )
    assert.equal((await store.bySubject(second.subject))?.seekerVerifiedAt, null)
  })

  it('takes any colour name of the right form, so a new card colour needs no migration', async () => {
    for (const color of COLORS) assert.equal((await created(reservation(handle(), { color }))).color, color)
    await rawReservation({ color: 'violet' })
    for (const color of ['Lime', 'li me', 'lime2', 'l', 'a'.repeat(17), '']) {
      await assert.rejects(rawReservation({ color }), /violates check constraint "reservations_color_check"/, color)
    }
  })

  it('keeps both passkey columns for a passkey and neither for a secret Name Key', async () => {
    const id = () => randomBytes(16).toString('base64url')
    const key = randomBytes(77)
    await rawReservation({ keyKind: 'key' })
    await rawReservation({ keyKind: 'passkey', passkeyId: id(), passkeyKey: key })
    for (const row of [
      { keyKind: 'key', passkeyId: id() },
      { keyKind: 'key', passkeyKey: key },
      { keyKind: 'key', passkeyId: id(), passkeyKey: key },
      { keyKind: 'passkey', passkeyId: id() },
      { keyKind: 'passkey', passkeyKey: key },
      { keyKind: 'passkey' },
    ]) {
      await assert.rejects(
        rawReservation(row),
        /violates check constraint "reservations_passkey_columns"/,
        `${row.keyKind} with ${row.passkeyId ? 'an id' : 'no id'} and ${row.passkeyKey ? 'a key' : 'no key'}`,
      )
    }
  })

  it('keeps one backup Name Key per passkey reservation, never a key that holds a name, and drops it with the reservation', async () => {
    const passkeyReservation = () => {
      const id = randomBytes(16).toString('base64url')
      const publicKey = new Uint8Array(randomBytes(77))
      return created(
        reservation(handle(), {
          subject: passkeySubject(id),
          keyKind: 'passkey',
          passkey: { id, publicKey, counter: 0 },
        }),
      )
    }
    const mine = await passkeyReservation()
    const other = await passkeyReservation()
    const keyed = await created(reservation(handle()))
    const backup = subject('n1')
    assert.equal(mine.backupKey, false)
    assert.equal(await store.primaryOf(backup), null)
    assert.equal(await store.setBackup({ subject: mine.subject, backup }), 'set')
    assert.equal((await store.bySubject(mine.subject))?.backupKey, true)
    assert.equal(await store.primaryOf(backup), mine.subject)
    assert.equal(await store.primaryOf(mine.subject), null)

    // One key backs up one reservation; a key that holds a name backs up none; a backup key reserves nothing.
    assert.equal(await store.setBackup({ subject: other.subject, backup }), 'key_has_reservation')
    assert.equal(await store.setBackup({ subject: other.subject, backup: keyed.subject }), 'key_has_reservation')
    const refused = handle()
    assert.deepEqual(await store.create(reservation(refused, { subject: backup })), { status: 'key_has_reservation' })
    assert.equal(await names.state(refused), 'free')
    // Only a passkey reservation has one.
    assert.equal(await store.setBackup({ subject: keyed.subject, backup: subject('n1') }), 'no_reservation')
    assert.equal(await store.setBackup({ subject: subject('p1'), backup: subject('n1') }), 'no_reservation')

    // Replaced, then removed: the old key backs up nothing and is free for another reservation.
    const next = subject('n1')
    assert.equal(await store.setBackup({ subject: mine.subject, backup: next }), 'set')
    assert.equal(await store.primaryOf(backup), null)
    assert.equal(await store.primaryOf(next), mine.subject)
    assert.equal(await store.setBackup({ subject: mine.subject, backup: null }), 'removed')
    assert.equal(await store.primaryOf(next), null)
    assert.equal((await store.bySubject(mine.subject))?.backupKey, false)
    assert.equal(await store.setBackup({ subject: other.subject, backup }), 'set')
    assert.equal(await store.setBackup({ subject: mine.subject, backup: next }), 'set')

    // Gone with its reservation: moved to the app, or deleted.
    assert.equal((await store.transfer({ subject: other.subject, device: subject('k1') })).status, 'transferred')
    assert.equal(await store.primaryOf(backup), null)
    assert.equal(await store.delete(mine.subject), true)
    assert.equal(await store.primaryOf(next), null)
    const left = await raw<{ n: string }[]>`
      select count(*) as n from edge.reservations where backup_subject in (${backup}, ${next})`
    assert.equal(Number(left[0]?.n), 0)
    assert.equal((await store.create(reservation(handle(), { subject: backup }))).status, 'created')
  })

  it('takes a backup key only of the Name Key form, and only on a passkey reservation', async () => {
    const id = randomBytes(16).toString('base64url')
    const mine = await created(
      reservation(handle(), {
        subject: passkeySubject(id),
        keyKind: 'passkey',
        passkey: { id, publicKey: new Uint8Array(randomBytes(77)), counter: 0 },
      }),
    )
    const keyed = await created(reservation(handle()))
    const setRaw = (owner: string, value: string) =>
      raw`update edge.reservations set backup_subject = ${value} where key_subject = ${owner}`
    await assert.rejects(
      setRaw(keyed.subject, subject('n1')),
      /violates check constraint "reservations_backup_passkey"/,
    )
    for (const value of [subject('k1'), subject('p1'), 'n1_short']) {
      await assert.rejects(
        setRaw(mine.subject, value),
        /violates check constraint "reservations_backup_subject_check"/,
        value,
      )
    }
  })

  it('makes a key a backup or a Name Key one at a time, never both at once', async () => {
    const lockOf = (key: string) => `lunko-name-key.${key}`
    const id = randomBytes(16).toString('base64url')
    const mine = await created(
      reservation(handle(), {
        subject: passkeySubject(id),
        keyKind: 'passkey',
        passkey: { id, publicKey: new Uint8Array(randomBytes(77)), counter: 0 },
      }),
    )
    /** While a transaction that makes `key` a Name Key is still open, `step` waits for it. */
    async function whileOpen<T>(
      key: string,
      write: (tx: postgres.TransactionSql) => Promise<unknown>,
      step: () => Promise<T>,
    ) {
      let settled = false
      let pending: Promise<T> | undefined
      await raw.begin(async (tx) => {
        // The lock Edge takes for a Name Key (lockNameKey in src/reservations.ts).
        await tx`select pg_advisory_xact_lock(hashtextextended(${lockOf(key)}, 0))`
        await write(tx)
        pending = step()
        const done = () => {
          settled = true
        }
        void pending.then(done, done)
        await new Promise((resolve) => setTimeout(resolve, 300))
        assert.equal(settled, false, 'it waits for the other transaction')
      })
      return pending as Promise<T>
    }

    // A reservation being made with the key: the backup waits, then sees the name and refuses.
    const reserving = subject('n1')
    const backupFirst = whileOpen(
      reserving,
      (tx) => tx`insert into edge.names (handle, owner_subject) values (${handle()}, ${reserving})`,
      () => store.setBackup({ subject: mine.subject, backup: reserving }),
    )
    assert.equal(await backupFirst, 'key_has_reservation')

    // The key being made a backup: the reservation waits, then sees it and refuses.
    const backing = subject('n1')
    const refused = handle()
    const reservationFirst = whileOpen(
      backing,
      (tx) => tx`update edge.reservations set backup_subject = ${backing} where key_subject = ${mine.subject}`,
      () => store.create(reservation(refused, { subject: backing })),
    )
    assert.deepEqual(await reservationFirst, { status: 'key_has_reservation' })
    assert.equal(await names.state(refused), 'free')
  })

  it('keeps on every code the Name Key that asked for it', async () => {
    const mine = await created(reservation(handle()))
    const insert = (keySubject: string | null) => {
      const fresh = newCode()
      return raw`
        insert into edge.reservation_codes (code_hash, watch, kind, handle, key_subject, expires_at)
        values (${fresh.codeHash}, ${fresh.watch}, 'transfer', ${mine.handle}, ${keySubject}, now() + interval '2 minutes')`
    }
    await assert.rejects(insert(null), /violates not-null constraint/)
    await assert.rejects(insert(subject('k1')), /violates check constraint "reservation_codes_key_subject_check"/)
    await assert.rejects(insert('n1_short'), /violates check constraint "reservation_codes_key_subject_check"/)
    await insert(mine.subject)
    const qr = await code('transfer', mine)
    assert.equal((await store.code(qr.codeHash))?.subject, mine.subject)
  })

  it('has no column for an e-mail, a phone number, a wallet address, an X account or a secret key', async () => {
    const rows = await raw<{ table_name: string; column_name: string }[]>`
      select table_name, column_name from information_schema.columns
      where table_schema = 'edge'
        and table_name in ('names', 'reservations', 'reservation_codes', 'spent_proofs', 'reservation_limits', 'telegram_waits',
          'genesis_tokens', 'waves')
      order by table_name, ordinal_position`
    const columns = rows.map((row) => `${row.table_name}.${row.column_name}`)
    assert.deepEqual(columns, [
      'genesis_tokens.token_hash',
      'genesis_tokens.key_subject',
      'genesis_tokens.verified_at',
      'names.handle',
      'names.owner_subject',
      'names.created_at',
      'names.skeleton',
      'names.member_no',
      'reservation_codes.code_hash',
      'reservation_codes.watch',
      'reservation_codes.kind',
      'reservation_codes.handle',
      'reservation_codes.key_subject',
      'reservation_codes.expires_at',
      'reservation_codes.used_at',
      'reservation_codes.device_subject',
      'reservation_codes.device_tag',
      'reservation_codes.declined_at',
      'reservation_codes.locale',
      'reservation_limits.client_hash',
      'reservation_limits.day',
      'reservation_limits.count',
      'reservations.handle',
      'reservations.key_subject',
      'reservations.key_kind',
      'reservations.passkey_id',
      'reservations.passkey_public_key',
      'reservations.passkey_counter',
      'reservations.member_no',
      'reservations.color',
      'reservations.card',
      'reservations.invites',
      'reservations.referrer_card',
      'reservations.wave_opened_at',
      'reservations.seeker_verified_at',
      'reservations.network_hash',
      'reservations.backup_subject',
      'reservations.created_at',
      'spent_proofs.id',
      'spent_proofs.expires_at',
      'telegram_waits.key_subject',
      'telegram_waits.chat_id',
      'telegram_waits.locale',
      'telegram_waits.consent',
      'telegram_waits.consented_at',
      'telegram_waits.claimed_at',
      'telegram_waits.attempts',
      'waves.wave',
      'waves.opened_at',
    ])
  })

  it('never lets Edge move or delete a name that is in the app', async () => {
    const name = handle()
    await names.claim(name, subject('k1'))
    assert.equal((await raw`delete from edge.names where handle = ${name} returning handle`).length, 0)
    assert.equal(
      (await raw`update edge.names set owner_subject = ${subject('k1')} where handle = ${name} returning handle`)
        .length,
      0,
    )
    assert.equal(
      (await raw`update edge.names set member_no = 1 where handle = ${name} returning handle`).length,
      0,
      'nor give an app name a founder number',
    )
    const mine = await created(reservation(handle()))
    await assert.rejects(
      async () => {
        await raw`update edge.names set owner_subject = ${subject('n1')} where handle = ${mine.handle}`
      },
      /row-level security/,
      'a reserved name moves only to a device key',
    )
    await assert.rejects(
      async () => {
        await raw`update edge.names set handle = ${handle()} where handle = ${mine.handle}`
      },
      /permission denied/,
      'a name itself never changes',
    )
  })

  it('counts an invite only from another network than the card that sent it', async () => {
    const network = randomBytes(32).toString('hex')
    const host = await created(reservation(handle(), { network }))
    const self = await created(reservation(handle(), { referrer: host.card, network }))
    assert.equal((await store.byCard(host.card))?.invites, 0)
    assert.equal(await store.delete(self.subject), true)
    assert.equal((await store.byCard(host.card))?.invites, 0, 'nothing to take back')
    await created(reservation(handle(), { referrer: host.card, network: randomBytes(32).toString('hex') }))
    await created(reservation(handle(), { referrer: host.card, network: null }))
    assert.equal((await store.byCard(host.card))?.invites, 2, 'another network, or an unknown one, counts')
    const stored = await raw<{ network_hash: string | null }[]>`
      select network_hash from edge.reservations where key_subject = ${host.subject}`
    assert.deepEqual([...stored], [{ network_hash: network }])
  })

  /** Waits until a statement of another connection, like `pattern`, waits for a lock. */
  async function waitingOnLock(pattern: string): Promise<void> {
    for (let attempt = 0; attempt < 400; attempt += 1) {
      const rows = await raw<{ n: string }[]>`
        select count(*) as n from pg_stat_activity
        where datname = current_database() and wait_event_type = 'Lock' and query ilike ${pattern}`
      if (Number(rows[0]?.n) > 0) return
      await new Promise((resolve) => setTimeout(resolve, 25))
    }
    throw new Error(`nothing like ${pattern} waited for a lock`)
  }

  it('opens a wave in batches, past one batch in a single run', async () => {
    const rows = Array.from({ length: OPEN_BATCH + 1 }, () => ({
      handle: handle(),
      subject: subject('n1'),
      card: newCard(),
    }))
    await raw.begin(async (tx) => {
      await tx`insert into edge.names ${tx(rows.map((row) => ({ handle: row.handle, owner_subject: row.subject })))}`
      await tx`insert into edge.reservations ${tx(
        rows.map((row) => ({
          handle: row.handle,
          key_subject: row.subject,
          key_kind: 'key',
          color: 'lime',
          card: row.card,
        })),
      )}`
    })
    const report = await store.sweep({ openWave: 3, termMs: RESERVATION_TERM_MS, limit: 0 })
    assert.ok(report.opened >= OPEN_BATCH + 1, `${report.opened}`)
    const waiting = await raw<{ n: string }[]>`
      select count(*) as n from edge.reservations
      where key_subject = any(${rows.map((row) => row.subject)}) and wave_opened_at is null`
    assert.equal(Number(waiting[0]?.n), 0)
    const waves = await raw<{ wave: number }[]>`select wave from edge.waves order by wave`
    assert.deepEqual(
      waves.map((row) => row.wave),
      [1, 2, 3],
      'when each wave first opened',
    )
  })

  it('lets a lapse take only the reservation whose term ran out, never a newer one of the same key', async () => {
    const key = subject('n1')
    await created(reservation(handle(), { subject: key }))
    await raw`update edge.reservations set wave_opened_at = now() - interval '31 days' where key_subject = ${key}`
    const holder = postgres(url, { max: 1, prepare: false, ssl: 'require' })
    const sweeper = createPostgresReservationStore(url)
    const fresh = handle()
    try {
      let sweeping: Promise<SweepCounts> | undefined
      await holder.begin(async (tx) => {
        // Every delete on the table waits for this transaction; the sweep has picked its lapses by then.
        await tx`lock table edge.reservations in share mode`
        sweeping = sweeper.sweep({ openWave: 0, termMs: RESERVATION_TERM_MS, limit: 1_000_000 })
        await waitingOnLock('%delete from edge.reservations where key_subject%')
        // Meanwhile the key leaves its old reservation and makes a new one.
        await tx`delete from edge.reservations where key_subject = ${key}`
        await tx`delete from edge.names where owner_subject = ${key}`
        await tx`insert into edge.names (handle, owner_subject) values (${fresh}, ${key})`
        await tx`
          insert into edge.reservations (handle, key_subject, key_kind, color, card)
          values (${fresh}, ${key}, 'key', 'lime', ${newCard()})`
      })
      await sweeping
      assert.equal((await store.bySubject(key))?.handle, fresh, 'the new reservation stays')
      assert.equal(await names.ownerOf(fresh), key)
    } finally {
      await sweeper.close?.()
      await holder.end({ timeout: 5 })
    }
  })

  it('locks a reservation before its code, as a delete does: a move and a Telegram start never deadlock with one', async () => {
    const holder = postgres(url, { max: 1, prepare: false, ssl: 'require' })
    const other = createPostgresReservationStore(url)
    try {
      // A delete locks the reservation, then its codes. A confirm and a Telegram start must take the same order.
      const mine = await created(reservation(handle()))
      const qr = await code('transfer', mine)
      assert.equal((await scan(mine, qr.codeHash, subject('k1'))).status, 'waiting')
      let confirming: Promise<unknown> | undefined
      await holder.begin(async (tx) => {
        await tx`select 1 from edge.reservations where key_subject = ${mine.subject} for update`
        confirming = other.confirm({ subject: mine.subject, handle: mine.handle, watch: qr.watch, accept: true })
        await waitingOnLock('%edge.reservations r where r.key_subject%')
        await tx`select 1 from edge.reservation_codes where code_hash = ${qr.codeHash} for update`
      })
      assert.equal(((await confirming) as { status: string }).status, 'transferred')

      const linked = await created(reservation(handle()))
      const start = await code('telegram', linked, 30 * 60_000)
      let starting: Promise<unknown> | undefined
      await holder.begin(async (tx) => {
        await tx`select 1 from edge.reservations where key_subject = ${linked.subject} for update`
        starting = other.telegramStart({ codeHash: start.codeHash, chatId: chatId(), consent: 'one-wave-message-v1' })
        await waitingOnLock('%edge.%')
        await tx`select 1 from edge.reservation_codes where code_hash = ${start.codeHash} for update`
      })
      assert.equal(await starting, 'connected')
    } finally {
      await other.close?.()
      await holder.end({ timeout: 5 })
    }
  })

  it('forgets the spent tokens and the network hashes 30 days after the last wave opened, not a minute before', async () => {
    let clock = Date.now() + 400 * 86_400_000
    const timed = createPostgresReservationStore(url, () => clock)
    try {
      // The last wave may have opened in an earlier case or run already; if not, it opens now.
      await timed.sweep({ openWave: 3, termMs: RESERVATION_TERM_MS, limit: 0 })
      const waves = await raw<{ opened_at: Date }[]>`select opened_at from edge.waves where wave = 3`
      clock = (waves[0] as { opened_at: Date }).opened_at.getTime() + RESERVATION_TERM_MS - 60_000
      const token = randomBytes(32).toString('hex')
      const first = await created(reservation(handle(), { network: randomBytes(32).toString('hex') }))
      assert.equal(
        (await timed.verifySeeker({ subject: first.subject, tokenHashes: [token], codeHash: null })).status,
        'verified',
      )
      const early = await timed.sweep({ openWave: 3, termMs: RESERVATION_TERM_MS, limit: 0 })
      assert.equal(early.purged, 0, 'a minute before the term nothing goes')
      assert.equal((await raw`select 1 from edge.genesis_tokens where token_hash = ${token}`).length, 1)
      const kept = await raw<{ network_hash: string | null }[]>`
        select network_hash from edge.reservations where key_subject = ${first.subject}`
      assert.notEqual(kept[0]?.network_hash ?? null, null)
      clock += 2 * 60_000
      const purge = await timed.sweep({ openWave: 3, termMs: RESERVATION_TERM_MS, limit: 0 })
      assert.ok(purge.purged >= 2, `the token and the network hash go a minute after the term (${purge.purged})`)
      const living = await created(reservation(handle(), { network: randomBytes(32).toString('hex') }))
      const report = await timed.sweep({ openWave: 3, termMs: RESERVATION_TERM_MS, limit: 0 })
      assert.equal(report.purged, 1, 'a network hash written after the term goes at the next run')
      assert.equal((await raw`select 1 from edge.genesis_tokens where token_hash = ${token}`).length, 0)
      const hashes = await raw<{ network_hash: string | null }[]>`
        select network_hash from edge.reservations where key_subject = any(${[first.subject, living.subject]})`
      assert.deepEqual([...hashes], [{ network_hash: null }, { network_hash: null }])
      assert.equal(
        (await timed.verifySeeker({ subject: living.subject, tokenHashes: [token], codeHash: null })).status,
        'verified',
      )
    } finally {
      await timed.close?.()
    }
  })
  it('binds one inbox per account and one account per inbox, rebinds on a reinstall, and keeps the time of the same binding', async () => {
    const inboxes = createPostgresInboxStore(url)
    try {
      const anna = subject('k1')
      const roman = subject('k1')
      assert.equal((await names.claim(handle(), anna)).status, 'claimed')
      assert.equal((await names.claim(handle(), roman)).status, 'claimed')
      const first = randomBytes(32).toString('hex')
      const second = randomBytes(32).toString('hex')
      const bound = await inboxes.bind(anna, first)
      assert.equal(bound.status, 'bound')
      assert.deepEqual(await inboxes.bind(anna, first), bound, 'the same inbox again keeps its time')
      assert.deepEqual(await inboxes.bind(roman, first), { status: 'taken' })
      const moved = await inboxes.bind(anna, second)
      assert.equal(moved.status === 'bound' ? moved.binding.inboxId : null, second)
      assert.equal((await inboxes.get(anna))?.inboxId, second, 'one binding per account')
      assert.equal((await inboxes.bind(roman, first)).status, 'bound', 'the inbox she gave up')
      assert.deepEqual(await inboxes.bind(roman, second), { status: 'taken' }, 'a rebind onto a held inbox too')
      assert.equal((await inboxes.get(roman))?.inboxId, first)
      assert.equal(await inboxes.get(subject('k1')), null)
    } finally {
      await inboxes.close?.()
    }
  })

  it('binds an inbox only to a device key that holds a name, and Edge’s role never deletes a binding', async () => {
    const inboxes = createPostgresInboxStore(url)
    try {
      const nameless = subject('k1')
      await assert.rejects(
        inboxes.bind(nameless, randomBytes(32).toString('hex')),
        (error: { code?: string }) => error.code === '23503',
      )
      const reserved = await created(reservation(handle()))
      await assert.rejects(
        raw`insert into edge.inboxes (owner_subject, inbox_id) values (${reserved.subject}, ${randomBytes(32).toString('hex')})`,
        (error: { code?: string }) => error.code === '23514',
        'a Name Key of a reservation binds no inbox',
      )
      const owner = subject('k1')
      await names.claim(handle(), owner)
      assert.equal((await inboxes.bind(owner, randomBytes(32).toString('hex'))).status, 'bound')
      await assert.rejects(
        raw`delete from edge.inboxes where owner_subject = ${owner}`,
        (error: { code?: string }) => error.code === '42501',
      )
      await assert.rejects(
        raw`insert into edge.inboxes (owner_subject, inbox_id) values (${subject('k1')}, ${'AB'.repeat(32)})`,
        (error: { code?: string }) => error.code === '23514',
        'an inbox id is 64 lowercase hex characters',
      )
    } finally {
      await inboxes.close?.()
    }
  })

  it('keeps a spent binding challenge five minutes past its expiry, by Edge’s clock', async () => {
    let clock = Date.now() - 3_600_000
    const inboxes = createPostgresInboxStore(url, () => clock)
    try {
      const nonce = `${'1'.repeat(10)}.${randomBytes(16).toString('base64url')}.${randomBytes(32).toString('base64url')}`
      const expiresAt = clock + 120_000
      assert.equal(await inboxes.spendNonce(nonce, expiresAt), true)
      assert.equal(await inboxes.spendNonce(nonce, expiresAt), false)
      clock = expiresAt + SPENT_GRACE_MS - 1_000
      assert.equal(await inboxes.spendNonce(nonce, expiresAt), false, 'within the five minutes after')
      clock = expiresAt + SPENT_GRACE_MS + 1_000
      const other = `${'1'.repeat(10)}.${randomBytes(16).toString('base64url')}.${randomBytes(32).toString('base64url')}`
      assert.equal(await inboxes.spendNonce(other, clock + 120_000), true, 'the cleanup runs with the next spend')
      assert.equal(
        (await raw`select 1 from edge.inbox_nonces where nonce = ${nonce}`).length,
        0,
        'and forgets the old one',
      )
      await assert.rejects(
        raw`insert into edge.inbox_nonces (nonce, expires_at) values (${'not a challenge'}, now())`,
        (error: { code?: string }) => error.code === '23514',
      )
    } finally {
      await inboxes.close?.()
    }
  })

  it('counts the operator figures and lists the names from the tables, with nothing private in them', async () => {
    const operator = createPostgresOperatorStore(url)
    const wallets = createPostgresWalletStore(url)
    const inboxes = createPostgresInboxStore(url)
    try {
      const earlier = await operator.overview(Date.now())
      // Two reservations, the second invited by the first from another network, a third that moves
      // to the app, and a name claimed straight in the app.
      const prefix = `o${randomBytes(4).toString('hex')}`
      const first = await created(reservation(`${prefix}a`, { network: 'a'.repeat(64) }))
      const second = await created(
        reservation(`${prefix}b`, { referrer: first.card, network: 'b'.repeat(64), color: 'iris' }),
      )
      const third = await created(reservation(`${prefix}c`))
      const token = randomBytes(32).toString('hex')
      assert.equal(
        (await store.verifySeeker({ subject: first.subject, tokenHashes: [token], codeHash: null })).status,
        'verified',
      )
      const link = await code('telegram', second, 30 * 60_000)
      const chat = chatId()
      assert.equal(
        await store.telegramStart({ codeHash: link.codeHash, chatId: chat, consent: 'one-wave-message-v1' }),
        'connected',
      )
      const device = subject('k1')
      assert.equal((await store.transfer({ subject: third.subject, device })).status, 'transferred')
      const app = subject('k1')
      assert.equal((await names.claim(`${prefix}d`, app)).status, 'claimed')
      const wallet = newKeys().address
      const mint = newKeys().address
      await wallets.bind(device, wallet)
      assert.equal(await wallets.showBadge(device, mint), 'shown')
      const inbox = randomBytes(32).toString('hex')
      assert.equal((await inboxes.bind(app, inbox)).status, 'bound')

      const later = await operator.overview(Date.now())
      const change = (pick: (figures: OverviewFigures) => number) => pick(later) - pick(earlier)
      assert.equal(
        change((figures) => figures.reservations.active),
        2,
      )
      assert.equal(
        change((figures) => figures.reservations.today),
        3,
        'the moved one still counts on its day',
      )
      assert.equal(
        change((figures) => figures.reservations.last7d),
        3,
      )
      assert.equal(
        change((figures) => figures.reservations.movedToApp),
        1,
      )
      assert.equal(
        change((figures) => figures.reservations.seekerVerified),
        1,
      )
      assert.equal(
        change((figures) => figures.reservations.telegramWaiting),
        1,
      )
      assert.equal(
        change((figures) => figures.reservations.invitesCounted),
        1,
      )
      assert.equal(
        change((figures) => figures.reservations.byWave[1]),
        1,
      )
      assert.equal(
        change((figures) => figures.reservations.byWave[2]),
        0,
      )
      assert.equal(
        change((figures) => figures.reservations.byWave[3]),
        1,
      )
      assert.equal(
        change((figures) => figures.reservations.founders),
        [first, second, third].filter((mine) => mine.memberNo <= 10_000).length,
      )
      assert.equal(later.reservations.highestNumber, third.memberNo, 'the moved name holds the newest number')
      const { 1: one, 2: two, 3: three } = later.reservations.byWave
      assert.equal(one + two + three, later.reservations.active)
      assert.equal(
        change((figures) => figures.names.total),
        4,
      )
      assert.equal(
        change((figures) => figures.names.app),
        2,
      )
      assert.equal(
        change((figures) => figures.inboxes),
        1,
      )
      assert.equal(
        change((figures) => figures.walletsLinked),
        1,
      )
      assert.equal(later.daily.length, 30)
      assert.equal(later.daily.at(-1)?.day, dayOf(Date.now()))
      assert.equal(
        change((figures) => figures.daily.at(-1)?.reservations ?? 0),
        3,
      )
      assert.equal(
        change((figures) => figures.daily.at(-1)?.appNames ?? 0),
        1,
      )

      const page = await operator.names({ q: prefix, cursor: null, limit: 2 })
      assert.equal(page.total, 4)
      const [claimed, moved] = page.items
      assert.ok(claimed && Date.parse(claimed.createdAt) >= Date.parse(third.createdAt), 'newest first')
      assert.deepEqual(
        { ...claimed, createdAt: undefined },
        {
          handle: `${prefix}d`,
          number: null,
          color: null,
          createdAt: undefined,
          status: 'app',
          wave: null,
          invites: null,
          telegram: false,
          seeker: false,
        },
      )
      assert.deepEqual(moved, {
        handle: `${prefix}c`,
        number: third.memberNo,
        color: null,
        createdAt: third.createdAt,
        status: 'app',
        wave: null,
        invites: null,
        telegram: false,
        seeker: true,
      })
      assert.ok(page.next)
      const rest = await operator.names({ q: prefix, cursor: parseNamesQuery({ cursor: page.next }).cursor, limit: 2 })
      assert.equal(rest.next, null)
      assert.deepEqual(rest.items, [
        {
          handle: `${prefix}b`,
          number: second.memberNo,
          color: 'iris',
          createdAt: second.createdAt,
          status: 'reserved',
          wave: 3,
          invites: 0,
          telegram: true,
          seeker: false,
        },
        {
          handle: `${prefix}a`,
          number: first.memberNo,
          color: 'lime',
          createdAt: first.createdAt,
          status: 'reserved',
          wave: 1,
          invites: 1,
          telegram: false,
          seeker: true,
        },
      ])
      assert.equal((await operator.names({ q: `${prefix}b`, cursor: null, limit: 50 })).total, 1)
      const text = JSON.stringify([page, rest])
      for (const secret of [first, second, third]
        .flatMap((mine) => [mine.subject, mine.card])
        .concat([device, app, wallet, mint, inbox, token, String(chat)])) {
        assert.ok(!text.includes(secret), 'no key subject, card, address, hash, chat or inbox')
      }
    } finally {
      await operator.close?.()
      await wallets.close?.()
      await inboxes.close?.()
    }
  })
})
