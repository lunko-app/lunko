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
  newCard,
  newCode,
  passkeySubject,
  type NewReservation,
  type Reservation,
  type ReservationStore,
} from '../src/reservations.ts'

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
  const code = async (kind: 'transfer' | 'seeker', mine: Pick<Reservation, 'handle' | 'subject'>, ttlMs = 120_000) => {
    const fresh = newCode()
    await store.addCode({
      codeHash: fresh.codeHash,
      watch: fresh.watch,
      kind,
      handle: mine.handle,
      subject: mine.subject,
      expiresAt: Date.now() + ttlMs,
    })
    return fresh
  }

  /** A reservation row written straight to the table as Edge's role, past the store's own checks. */
  async function rawReservation(row: { color?: string; keyKind?: string; passkeyId?: string | null; passkeyKey?: Buffer | null }) {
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
      reservation(handle(), { subject: passkeySubject(id), keyKind: 'passkey', passkey: { id, publicKey, counter: 0 } }),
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

  it('spends single-use proofs once and counts reservations per client a day', async () => {
    const id = randomBytes(32).toString('hex')
    assert.equal(await store.spend(id, Date.now() + 60_000), true)
    assert.equal(await store.spend(id, Date.now() + 60_000), false)
    const client = randomBytes(32).toString('hex')
    assert.equal(await store.count(client, 2), true)
    assert.equal(await store.count(client, 2), true)
    assert.equal(await store.count(client, 2), false)
  })

  it('moves a name to a device key with a code, and tells the code watcher', async () => {
    const name = handle()
    const mine = await created(reservation(name))
    const qr = await code('transfer', mine)
    const spare = await code('transfer', mine)
    const device = subject('k1')
    const moved = await store.transfer({ subject: mine.subject, device, deviceTag: 'a1b2c3d4', codeHash: qr.codeHash })
    assert.equal(moved.status, 'transferred')
    assert.equal(await names.ownerOf(name), device)
    assert.equal(await store.bySubject(mine.subject), null)
    const watched = await store.watch(qr.watch)
    assert.ok(watched?.usedAt)
    assert.equal(watched?.deviceTag, 'a1b2c3d4')
    assert.equal(watched?.handle, null)
    assert.equal(await store.code(spare.codeHash), null, 'the other codes of the name are gone')
    // The name is in the app now: the old Name Key can neither move nor free it.
    assert.deepEqual(
      await store.transfer({ subject: mine.subject, device: subject('k1'), deviceTag: '00000000', codeHash: null }),
      { status: 'no_reservation' },
    )
    assert.equal(await store.delete(mine.subject), false)
    assert.equal(await names.ownerOf(name), device)
  })

  it('moves nothing to a device that has a name, and leaves the code unused', async () => {
    const device = subject('k1')
    await names.claim(handle(), device)
    const mine = await created(reservation(handle()))
    const qr = await code('transfer', mine)
    assert.deepEqual(
      await store.transfer({ subject: mine.subject, device, deviceTag: '00000000', codeHash: qr.codeHash }),
      { status: 'key_has_name' },
    )
    assert.equal((await store.code(qr.codeHash))?.usedAt, null)
    assert.equal(await names.ownerOf(mine.handle), mine.subject)
    assert.ok(await store.bySubject(mine.subject))
  })

  it('refuses an expired code and a code of another kind', async () => {
    const mine = await created(reservation(handle()))
    const expired = await code('transfer', mine, -1000)
    const seeker = await code('seeker', mine)
    for (const codeHash of [expired.codeHash, seeker.codeHash]) {
      assert.deepEqual(
        await store.transfer({ subject: mine.subject, device: subject('k1'), deviceTag: '00000000', codeHash }),
        { status: 'code_expired' },
      )
    }
    assert.equal(await names.ownerOf(mine.handle), mine.subject)
  })

  it('decides every expiry by Edge’s clock, however far the database’s clock is off', async () => {
    const hour = 3_600_000
    const ahead = createPostgresReservationStore(url, () => Date.now() + hour)
    const behind = createPostgresReservationStore(url, () => Date.now() - hour)
    try {
      // Two minutes left by the database's clock; expired by Edge's clock, an hour ahead.
      const mine = await created(reservation(handle()))
      const fresh = await code('transfer', mine)
      assert.deepEqual(
        await ahead.transfer({ subject: mine.subject, device: subject('k1'), deviceTag: '00000000', codeHash: fresh.codeHash }),
        { status: 'code_expired' },
      )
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

  it('lets one Genesis Token verify one reservation, and spends a Seeker code with it', async () => {
    const first = await created(reservation(handle()))
    const second = await created(reservation(handle()))
    const token = randomBytes(32).toString('hex')
    const verified = await store.verifySeeker({ subject: first.subject, tokenHashes: [token], codeHash: null })
    assert.equal(verified.status, 'verified')
    assert.ok((await store.bySubject(first.subject))?.seekerVerifiedAt)
    assert.deepEqual(await store.verifySeeker({ subject: second.subject, tokenHashes: [token], codeHash: null }), {
      status: 'token_in_use',
    })
    const qr = await code('seeker', second)
    const other = randomBytes(32).toString('hex')
    const withCode = await store.verifySeeker({ subject: second.subject, tokenHashes: [token, other], codeHash: qr.codeHash })
    assert.equal(withCode.status, 'verified')
    assert.ok((await store.code(qr.codeHash))?.usedAt)
    assert.deepEqual(await store.verifySeeker({ subject: second.subject, tokenHashes: [other], codeHash: qr.codeHash }), {
      status: 'code_used',
    })
    assert.deepEqual(await store.verifySeeker({ subject: subject('n1'), tokenHashes: [other], codeHash: null }), {
      status: 'no_reservation',
    })
  })

  it('deletes a reservation: the name is free again and its codes are gone', async () => {
    const name = handle()
    const mine = await created(reservation(name))
    const qr = await code('transfer', mine)
    assert.equal(await store.delete(mine.subject), true)
    assert.equal(await names.state(name), 'free')
    assert.equal(await store.code(qr.codeHash), null)
    assert.equal(await store.delete(mine.subject), false)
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
    assert.deepEqual(await store.transfer({ subject: second.subject, device, deviceTag: '00000000', codeHash: late.codeHash }), {
      status: 'code_expired',
    })
    assert.deepEqual(await store.transfer({ subject: first.subject, device, deviceTag: '00000000', codeHash: late.codeHash }), {
      status: 'no_reservation',
    })
    assert.equal(await names.ownerOf(name), second.subject)
    assert.equal((await store.code(late.codeHash))?.usedAt, null)
    // A Seeker code is held to the same rule.
    const seeker = await code('seeker', first)
    const token = randomBytes(32).toString('hex')
    assert.deepEqual(await store.verifySeeker({ subject: second.subject, tokenHashes: [token], codeHash: seeker.codeHash }), {
      status: 'code_expired',
    })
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
        and table_name in ('names', 'reservations', 'reservation_codes', 'spent_proofs', 'reservation_limits')
      order by table_name, ordinal_position`
    const columns = rows.map((row) => `${row.table_name}.${row.column_name}`)
    assert.deepEqual(columns, [
      'names.handle',
      'names.owner_subject',
      'names.created_at',
      'names.skeleton',
      'reservation_codes.code_hash',
      'reservation_codes.watch',
      'reservation_codes.kind',
      'reservation_codes.handle',
      'reservation_codes.key_subject',
      'reservation_codes.expires_at',
      'reservation_codes.used_at',
      'reservation_codes.device_tag',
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
      'reservations.seeker_verified_at',
      'reservations.token_hash',
      'reservations.created_at',
      'spent_proofs.id',
      'spent_proofs.expires_at',
    ])
  })

  it('never lets Edge move or delete a name that is in the app', async () => {
    const name = handle()
    await names.claim(name, subject('k1'))
    assert.equal((await raw`delete from edge.names where handle = ${name} returning handle`).length, 0)
    assert.equal(
      (await raw`update edge.names set owner_subject = ${subject('k1')} where handle = ${name} returning handle`).length,
      0,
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
})
