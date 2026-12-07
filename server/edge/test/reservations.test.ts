// Site reservations of @names over HTTP, end to end with the in-memory stores: the invisible bot
// check, the Name Key (a secret key or a passkey), status and sessions, cards and invites, moving a
// name to the app, the Seeker check, the `.skr` hold, the daily limit and closed waves.

import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { copyFile, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, describe, it } from 'node:test'
import { pathToFileURL } from 'node:url'

import { solveChallenge, type Challenge } from 'altcha-lib'
import { deriveKey } from 'altcha-lib/algorithms/pbkdf2'

import { createEdgeApp } from '../src/app.ts'
import { keySubject, SIGNED_MESSAGE } from '../src/auth.ts'
import { loadConfig } from '../src/config.ts'
import { MemoryNameStore } from '../src/names.ts'
import {
  CODE_TTL_MS,
  COLORS,
  MemoryReservationStore,
  nameKeySubject,
  newCode,
  reservationMessage,
  transferMessage,
  type ReservationAction,
  type ReservationStore,
} from '../src/reservations.ts'
import { SKR_LOOKUP_TIMEOUT_MS } from '../src/reservation-routes.ts'
import { SEEKER_STATEMENT, signInMessageText, type WalletChallenge } from '../src/siws.ts'
import { MemoryWalletStore } from '../src/wallets.ts'
import { fakeMainnet, MAINNET, newKeys, signWith, type Keys } from './fake-mainnet.ts'
import { SoftPasskey } from './soft-passkey.ts'

// The proof of work is checked against the real clock too, so the test clock starts now and only
// moves forward.
let clock = Date.now()

const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/

const post = (url: string, body: unknown) =>
  fetch(url, { body: JSON.stringify(body), headers: { 'content-type': 'application/json' }, method: 'POST' })

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const json = async (response: Response): Promise<any> => response.json()

interface Edge {
  base: string
  chain: ReturnType<typeof fakeMainnet>
  logs: string[]
  close: () => void
}

async function startEdge(
  env: Record<string, string> = {},
  stores: { names?: MemoryNameStore; reservations?: ReservationStore } = {},
): Promise<Edge> {
  const chain = fakeMainnet()
  const logs: string[] = []
  const config = loadConfig({
    POW_COST: '100',
    POW_COUNTER_MAX: '10',
    RATE_LIMIT_PER_MINUTE: '100000',
    RESERVATION_LIMIT_PER_DAY: '1000',
    RPC_MAINNET_URL: MAINNET,
    // Reservations are off unless switched on; these tests are about them, so they switch them on.
    RESERVATIONS: 'on',
    OPEN_WAVE: '3',
    ...env,
  })
  const app = createEdgeApp(config, {
    fetchImpl: chain.fetchImpl,
    log: (line) => logs.push(line),
    names: stores.names ?? new MemoryNameStore(),
    now: () => clock,
    ...(stores.reservations ? { reservations: stores.reservations } : {}),
    wallets: new MemoryWalletStore(() => clock),
  })
  const server = createServer((req, res) => void app.handle(req, res))
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  return {
    base: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    chain,
    logs,
    close: () => server.close(),
  }
}

async function deviceChallenge(edge: Edge): Promise<string> {
  return (await json(await post(`${edge.base}/auth/challenge`, {}))).nonce as string
}

/** Solves the invisible check the way the site does in the background. */
async function pow(edge: Edge): Promise<string> {
  const challenge = (await json(await fetch(`${edge.base}/reservations/pow`))) as Challenge
  const solution = await solveChallenge({ challenge, deriveKey })
  assert.ok(solution)
  return Buffer.from(JSON.stringify({ challenge, solution }), 'utf8').toString('base64')
}

/** What a secret Name Key sends for one action. */
function signedProof(key: Keys, action: ReservationAction, nonce: string, extra: { handle?: string; device?: string } = {}) {
  return {
    kind: 'key',
    publicKey: key.hex,
    nonce,
    signature: signWith(key, reservationMessage(action, nonce, extra)).toString('hex'),
  }
}

async function keyProof(edge: Edge, key: Keys, action: ReservationAction) {
  return signedProof(key, action, await deviceChallenge(edge))
}

/** The body of a reservation: a fresh proof-of-work and the key's signature over a fresh challenge. */
async function reservationBody(edge: Edge, handle: string, key: Keys, extra: Record<string, unknown> = {}) {
  const nonce = await deviceChallenge(edge)
  return { handle, color: 'lime', pow: await pow(edge), key: signedProof(key, 'reserve', nonce, { handle }), ...extra }
}

async function reserve(edge: Edge, handle: string, key: Keys, extra: Record<string, unknown> = {}) {
  return post(`${edge.base}/reservations`, await reservationBody(edge, handle, key, extra))
}

async function registerPasskey(edge: Edge, passkey: SoftPasskey, handle: string) {
  const { options } = await json(await post(`${edge.base}/reservations/passkey/options`, { locale: 'en' }))
  return post(`${edge.base}/reservations`, {
    handle,
    color: 'iris',
    pow: await pow(edge),
    key: { kind: 'passkey', response: passkey.register(options) },
  })
}

async function passkeyProof(edge: Edge, passkey: SoftPasskey, action: ReservationAction, device?: string) {
  const { options } = await json(
    await post(`${edge.base}/reservations/passkey/challenge`, device ? { action, device } : { action }),
  )
  return { kind: 'passkey', response: passkey.authenticate(options) }
}

/** The app moves a reserved name to its device key. */
async function transfer(edge: Edge, device: Keys, proof: (nonce: string) => unknown) {
  const nonce = await deviceChallenge(edge)
  return post(`${edge.base}/reservations/transfer`, {
    device: { publicKey: device.hex, nonce, signature: signWith(device, transferMessage(nonce)).toString('hex') },
    proof: await proof(nonce),
  })
}

/** The app claims a name for its device key. */
async function claimInApp(edge: Edge, device: Keys, handle: string, skr?: unknown) {
  const nonce = await deviceChallenge(edge)
  return post(`${edge.base}/names`, {
    handle,
    nonce,
    publicKey: device.hex,
    signature: signWith(device, SIGNED_MESSAGE.nameClaim(handle, nonce)).toString('hex'),
    ...(skr ? { skr } : {}),
  })
}

function signInWith(challenge: WalletChallenge, wallet: Keys) {
  const message = signInMessageText(challenge, wallet.address)
  return {
    address: wallet.address,
    message: Buffer.from(message, 'utf8').toString('base64'),
    signature: signWith(wallet, message).toString('base64'),
  }
}

async function seekerSignIn(edge: Edge, wallet: Keys) {
  return signInWith((await json(await post(`${edge.base}/seeker/challenge`, {}))) as WalletChallenge, wallet)
}

const deviceTagOf = (device: Keys) =>
  createHash('sha256').update(Buffer.from(device.hex, 'hex')).digest('hex').slice(0, 8)

describe('Lunko Edge · name reservations on the site', () => {
  let edge: Edge
  const status = () => `${edge.base}/reservations/status`

  before(async () => {
    edge = await startEdge()
  })
  after(() => edge.close())

  it('answers whether a name is free, taken, a look-alike, reserved or held for a .skr owner', async () => {
    assert.deepEqual(await json(await fetch(`${edge.base}/names/olena_free`)), { handle: 'olena_free', available: true })
    assert.equal((await reserve(edge, 'olena_k', newKeys())).status, 201)
    assert.deepEqual(await json(await fetch(`${edge.base}/names/olena_k`)), {
      handle: 'olena_k',
      available: false,
      reason: 'taken',
    })
    assert.deepEqual(await json(await fetch(`${edge.base}/names/@O1ENA_K`)), {
      handle: 'o1ena_k',
      available: false,
      reason: 'look_alike',
    })
    assert.equal((await json(await fetch(`${edge.base}/names/supp0rt`))).reason, 'reserved')
    assert.equal((await json(await fetch(`${edge.base}/names/my_lunko`))).reason, 'reserved')
    for (const [name, rule] of [
      ['abc', 'length'],
      ['9lives', 'start'],
      ['olena__k', 'double_underscore'],
      ['olena_', 'end'],
      ['олена', 'characters'],
    ] as const) {
      const response = await fetch(`${edge.base}/names/${encodeURIComponent(name)}`)
      assert.equal(response.status, 400, name)
      const body = await json(response)
      assert.equal(body.error, 'invalid_handle')
      assert.equal(body.rule, rule, name)
    }
    await edge.chain.registerSkr('mariana', newKeys().address)
    assert.equal((await json(await fetch(`${edge.base}/names/mariana`))).reason, 'held_for_skr')
  })

  it('reserves a name with a secret Name Key behind an invisible check', async () => {
    const key = newKeys()
    const response = await reserve(edge, 'taras_m', key)
    assert.equal(response.status, 201)
    const body = await json(response)
    assert.deepEqual(Object.keys(body).sort(), ['card', 'color', 'founder', 'handle', 'keyKind', 'memberNo', 'wave'])
    assert.equal(body.handle, 'taras_m')
    assert.equal(body.keyKind, 'key')
    assert.equal(body.color, 'lime')
    assert.equal(body.founder, true)
    assert.equal(body.wave, 3)
    assert.ok(Number.isInteger(body.memberNo) && body.memberNo > 0)
    assert.match(body.card, /^[A-Za-z0-9]{8}$/)

    const again = await reserve(edge, 'taras_two', key)
    assert.equal(again.status, 409)
    assert.equal((await json(again)).error, 'key_has_reservation', 'one Name Key holds one reservation')

    // One registry: the app cannot claim a reserved name or its look-alike.
    const inApp = await claimInApp(edge, newKeys(), 'taras_m')
    assert.equal(inApp.status, 409)
    assert.equal((await json(inApp)).error, 'taken')
    assert.equal((await json(await claimInApp(edge, newKeys(), 'tarasm'))).error, 'look_alike')

    // A taken name is refused before any proof is spent: the same proofs then reserve another name.
    const other = newKeys()
    const nonce = await deviceChallenge(edge)
    const solved = await pow(edge)
    const request = (handle: string, extra: Record<string, unknown> = {}) => ({
      handle,
      color: 'sun',
      pow: solved,
      key: signedProof(other, 'reserve', nonce, { handle }),
      ...extra,
    })
    const taken = await post(`${edge.base}/reservations`, request('taras_m'))
    assert.equal(taken.status, 409)
    assert.equal((await json(taken)).error, 'taken')
    assert.equal((await post(`${edge.base}/reservations`, request('taras_k'))).status, 201)

    // Each proof works once.
    const spentPow = await post(`${edge.base}/reservations`, request('taras_x'))
    assert.equal(spentPow.status, 403)
    assert.equal((await json(spentPow)).error, 'bot_check_failed')
    const spentNonce = await post(`${edge.base}/reservations`, request('taras_y', { pow: await pow(edge) }))
    assert.equal(spentNonce.status, 409)
    assert.equal((await json(spentNonce)).error, 'nonce_used')
  })

  it('refuses a missing or forged check, a forged key signature, a reserved name and an unknown colour', async () => {
    const key = newKeys()
    const reserveWith = async (extra: Record<string, unknown>) => {
      const nonce = await deviceChallenge(edge)
      return post(`${edge.base}/reservations`, {
        handle: 'zoryana',
        color: 'coral',
        pow: await pow(edge),
        key: signedProof(key, 'reserve', nonce, { handle: 'zoryana' }),
        ...extra,
      })
    }
    const missing = await reserveWith({ pow: undefined })
    assert.equal(missing.status, 400)
    assert.equal((await json(missing)).error, 'invalid_pow')

    const challenge = (await json(await fetch(`${edge.base}/reservations/pow`))) as Challenge
    const solution = await solveChallenge({ challenge, deriveKey })
    assert.ok(solution)
    // The derived key is the proof (the counter only says where it was found): a wrong key, or a
    // challenge made easier after Edge signed it, is refused.
    const flipped = `${solution.derivedKey.startsWith('0') ? '1' : '0'}${solution.derivedKey.slice(1)}`
    const easier = { ...challenge, parameters: { ...challenge.parameters, cost: 1 } }
    for (const forgedPayload of [
      { challenge, solution: { ...solution, derivedKey: flipped } },
      { challenge: easier, solution },
    ]) {
      const forged = await reserveWith({ pow: Buffer.from(JSON.stringify(forgedPayload)).toString('base64') })
      assert.equal(forged.status, 403)
      assert.equal((await json(forged)).error, 'bot_check_failed')
    }

    const nonce = await deviceChallenge(edge)
    const otherName = await reserveWith({ key: signedProof(key, 'reserve', nonce, { handle: 'zoryana_two' }) })
    assert.equal(otherName.status, 401, 'a signature covers the name it reserves')

    assert.equal((await json(await reserveWith({ handle: 'lunko_team' }))).error, 'reserved')
    assert.equal((await json(await reserveWith({ color: 'gold' }))).error, 'invalid_color')
    assert.equal((await json(await reserveWith({ key: { kind: 'email' } }))).error, 'invalid_key')
    assert.equal((await reserveWith({})).status, 201)
  })

  it('reserves a name with a passkey that proves it later; a session follows the proof', async () => {
    const passkey = new SoftPasskey()
    const { options } = await json(await post(`${edge.base}/reservations/passkey/options`, { locale: 'en' }))
    assert.equal(options.rp.id, 'lunko.app')
    assert.equal(options.user.name, 'LUNKO · Name Key')
    assert.equal(options.authenticatorSelection.residentKey, 'required')
    assert.equal(options.authenticatorSelection.userVerification, 'required')
    assert.equal(options.attestation, 'none')
    const created = await post(`${edge.base}/reservations`, {
      handle: 'iryna_s',
      color: 'iris',
      pow: await pow(edge),
      key: { kind: 'passkey', response: passkey.register(options) },
    })
    assert.equal(created.status, 201)
    assert.equal((await json(created)).keyKind, 'passkey')
    const replayed = await post(`${edge.base}/reservations`, {
      handle: 'iryna_t',
      color: 'iris',
      pow: await pow(edge),
      key: { kind: 'passkey', response: passkey.register(options) },
    })
    assert.equal(replayed.status, 401, 'a registration answer works once')

    const proven = await post(status(), { proof: await passkeyProof(edge, passkey, 'status') })
    assert.equal(proven.status, 200)
    const answer = await json(proven)
    assert.equal(answer.handle, 'iryna_s')
    assert.equal(answer.keyKind, 'passkey')
    assert.equal(answer.invites, 0)
    assert.equal(answer.wave, 3)
    assert.equal(answer.waveOpen, true)
    assert.deepEqual(answer.seeker, { verified: false, verifiedAt: null })
    assert.match(answer.createdAt, ISO)
    assert.match(answer.session.expiresAt, ISO)

    const bySession = await json(await post(status(), { proof: { kind: 'session', token: answer.session.token } }))
    assert.equal(bySession.handle, 'iryna_s')
    assert.equal(bySession.session, undefined, 'a session does not extend itself')

    // A passkey answer is spent once, and only for the action it was asked for.
    const once = await passkeyProof(edge, passkey, 'status')
    assert.equal((await post(status(), { proof: once })).status, 200)
    assert.equal((await post(status(), { proof: once })).status, 401)
    assert.equal((await post(status(), { proof: await passkeyProof(edge, passkey, 'delete') })).status, 401)
    const { options: request } = await json(await post(`${edge.base}/reservations/passkey/challenge`, { action: 'status' }))
    const elsewhere = { kind: 'passkey', response: passkey.authenticate(request, 'https://lunko.example') }
    assert.equal((await post(status(), { proof: elsewhere })).status, 401, 'another site cannot use the passkey')
    assert.equal((await post(status(), { proof: await passkeyProof(edge, new SoftPasskey(), 'status') })).status, 404)

    const forged = `${answer.session.token.split('.').slice(0, 2).join('.')}.${'A'.repeat(43)}`
    assert.equal((await json(await post(status(), { proof: { kind: 'session', token: forged } }))).error, 'invalid_session')
    clock += 11 * 60_000
    assert.equal(
      (await json(await post(status(), { proof: { kind: 'session', token: answer.session.token } }))).error,
      'expired_session',
    )
  })

  it('counts invites on a shared card and moves the reservation up the waves', async () => {
    const host = newKeys()
    const { card } = await json(await reserve(edge, 'nadia_k', host))
    const shown = await json(await fetch(`${edge.base}/cards/${card}`))
    assert.deepEqual(Object.keys(shown).sort(), ['color', 'founder', 'handle', 'memberNo'])
    assert.equal(shown.handle, 'nadia_k')
    const waves = [2, 2, 1]
    for (const [index, name] of ['nadia_f1', 'nadia_f2', 'nadia_f3'].entries()) {
      assert.equal((await reserve(edge, name, newKeys(), { referrer: card })).status, 201)
      const answer = await json(await post(status(), { proof: await keyProof(edge, host, 'status') }))
      assert.equal(answer.invites, index + 1)
      assert.equal(answer.wave, waves[index])
    }
    assert.equal((await fetch(`${edge.base}/cards/Zz000000`)).status, 404)
    assert.equal((await fetch(`${edge.base}/cards/not-a-card`)).status, 404)
  })

  it('deletes a reservation with its Name Key and frees the name', async () => {
    const key = newKeys()
    await reserve(edge, 'oksana_v', key)
    const other = newKeys()
    await reserve(edge, 'oksana_w', other)
    assert.equal(
      (await post(`${edge.base}/reservations/delete`, { proof: await keyProof(edge, other, 'status') })).status,
      401,
      'a proof signed for another action deletes nothing',
    )
    const deleted = await post(`${edge.base}/reservations/delete`, { proof: await keyProof(edge, key, 'delete') })
    assert.deepEqual(await json(deleted), { deleted: true })
    assert.equal((await json(await fetch(`${edge.base}/names/oksana_v`))).available, true)
    assert.equal((await json(await fetch(`${edge.base}/names/oksana_w`))).available, false)
    const twice = await post(`${edge.base}/reservations/delete`, { proof: await keyProof(edge, key, 'delete') })
    assert.equal(twice.status, 404)
  })

  it('moves a name to the app with a two-minute QR code, and the page learns it was used', async () => {
    const key = newKeys()
    await reserve(edge, 'bohdan_p', key)
    const issued = await post(`${edge.base}/reservations/transfer-code`, { proof: await keyProof(edge, key, 'transfer_code') })
    assert.equal(issued.status, 201)
    const code = await json(issued)
    assert.match(code.code, /^[A-Za-z0-9_-]{22}$/)
    assert.equal(code.url, `https://lunko.app/move#${code.code}`)
    assert.match(code.watch, /^[A-Za-z0-9_-]{16}$/)
    assert.equal(Date.parse(code.expiresAt) - clock, 120_000)
    const handoff = `${edge.base}/reservations/handoff/${code.watch}`
    assert.deepEqual(await json(await fetch(handoff)), { state: 'waiting', usedAt: null, device: null })

    const device = newKeys()
    const moved = await transfer(edge, device, () => ({ kind: 'code', code: code.code }))
    assert.equal(moved.status, 200)
    const answer = await json(moved)
    assert.equal(answer.handle, 'bohdan_p')
    assert.equal(answer.status, 'transferred')
    assert.equal(answer.founder, true)
    const watched = await json(await fetch(handoff))
    assert.equal(watched.state, 'used')
    assert.equal(watched.device, deviceTagOf(device))
    assert.match(watched.usedAt, ISO)

    // The name is the device's now, the code and the Name Key are done.
    assert.deepEqual(await json(await claimInApp(edge, device, 'bohdan_p')), { handle: 'bohdan_p', status: 'already_yours' })
    const reused = await transfer(edge, newKeys(), () => ({ kind: 'code', code: code.code }))
    assert.equal(reused.status, 409)
    assert.equal((await json(reused)).error, 'code_used')
    assert.equal((await post(status(), { proof: await keyProof(edge, key, 'status') })).status, 404)
  })

  it('moves a name with the Name Key itself, bound to the receiving device', async () => {
    const key = newKeys()
    await reserve(edge, 'marta_l', key)
    const device = newKeys()
    const wrongDevice = await transfer(edge, device, (nonce) => signedProof(key, 'transfer', nonce, { device: newKeys().hex }))
    assert.equal(wrongDevice.status, 401)
    const moved = await transfer(edge, device, (nonce) => signedProof(key, 'transfer', nonce, { device: device.hex }))
    assert.equal(moved.status, 200)
    assert.equal((await json(moved)).handle, 'marta_l')
    const another = newKeys()
    const twice = await transfer(edge, another, (nonce) => signedProof(key, 'transfer', nonce, { device: another.hex }))
    assert.equal(twice.status, 404, 'the same Name Key moves nothing a second time')

    const passkey = new SoftPasskey()
    assert.equal((await registerPasskey(edge, passkey, 'marta_p')).status, 201)
    const phone = newKeys()
    const otherPhone = await transfer(edge, phone, () => passkeyProof(edge, passkey, 'transfer', newKeys().hex))
    assert.equal(otherPhone.status, 401, 'a passkey answer for one device does not move the name to another')
    const viaPasskey = await transfer(edge, phone, () => passkeyProof(edge, passkey, 'transfer', phone.hex))
    assert.equal(viaPasskey.status, 200)
    assert.equal((await json(viaPasskey)).handle, 'marta_p')
  })

  it('does not move a name to a device that already has one, and keeps the code', async () => {
    const device = newKeys()
    assert.equal((await claimInApp(edge, device, 'pavlo_app')).status, 201)
    const key = newKeys()
    await reserve(edge, 'pavlo_site', key)
    const code = await json(
      await post(`${edge.base}/reservations/transfer-code`, { proof: await keyProof(edge, key, 'transfer_code') }),
    )
    const refused = await transfer(edge, device, () => ({ kind: 'code', code: code.code }))
    assert.equal(refused.status, 409)
    assert.equal((await json(refused)).error, 'key_has_name')
    assert.equal((await json(await fetch(`${edge.base}/reservations/handoff/${code.watch}`))).state, 'waiting')
    assert.equal((await transfer(edge, newKeys(), () => ({ kind: 'code', code: code.code }))).status, 200)
  })

  it('lets a QR code expire after two minutes', async () => {
    const key = newKeys()
    await reserve(edge, 'yurii_d', key)
    const code = await json(
      await post(`${edge.base}/reservations/transfer-code`, { proof: await keyProof(edge, key, 'transfer_code') }),
    )
    const handoff = `${edge.base}/reservations/handoff/${code.watch}`
    clock += 121_000
    assert.equal((await json(await fetch(handoff))).state, 'expired')
    const late = await transfer(edge, newKeys(), () => ({ kind: 'code', code: code.code }))
    assert.equal(late.status, 410)
    assert.equal((await json(late)).error, 'code_expired')
    assert.equal((await json(await fetch(`${edge.base}/names/yurii_d`))).reason, 'taken')
    clock += 10 * 60_000
    assert.equal((await fetch(handoff)).status, 404, 'the watcher forgets the code ten minutes after it expired')
  })

  it('verifies a Seeker with a Genesis Token: wave 1, one token for one reservation', async () => {
    const first = newKeys()
    const second = newKeys()
    await reserve(edge, 'sofia_r', first)
    await reserve(edge, 'sofia_q', second)
    const wallet = newKeys()
    const verify = `${edge.base}/seeker/verify`

    const noToken = await post(verify, { wallet: await seekerSignIn(edge, wallet), proof: await keyProof(edge, first, 'seeker') })
    assert.deepEqual(await json(noToken), { seeker: false, reason: 'no_token' })

    edge.chain.giveGenesisToken(wallet.address)
    const challenge = (await json(await post(`${edge.base}/seeker/challenge`, {}))) as WalletChallenge
    assert.equal(challenge.statement, SEEKER_STATEMENT)
    assert.equal(challenge.domain, 'lunko.app')
    const signIn = signInWith(challenge, wallet)
    const verified = await post(verify, { wallet: signIn, proof: await keyProof(edge, first, 'seeker') })
    assert.equal(verified.status, 200)
    const answer = await json(verified)
    assert.equal(answer.seeker, true)
    assert.equal(answer.wave, 1)
    assert.equal(answer.skr, null)
    assert.match(answer.verifiedAt, ISO)
    assert.equal(
      (await post(verify, { wallet: signIn, proof: await keyProof(edge, first, 'seeker') })).status,
      409,
      'a sign-in works once',
    )
    const after = await json(await post(status(), { proof: await keyProof(edge, first, 'status') }))
    assert.equal(after.wave, 1)
    assert.equal(after.seeker.verified, true)

    const twin = await post(verify, { wallet: await seekerSignIn(edge, wallet), proof: await keyProof(edge, second, 'seeker') })
    assert.equal(twin.status, 409)
    assert.equal((await json(twin)).error, 'token_in_use')

    // A sign-in made to bind a wallet in the app is not a Seeker check.
    const bind = (await json(await post(`${edge.base}/wallet/challenge`, {}))) as WalletChallenge
    const wrongPurpose = await post(verify, { wallet: signInWith(bind, newKeys()), proof: await keyProof(edge, second, 'seeker') })
    assert.equal(wrongPurpose.status, 401)
  })

  it('names the wallet .skr name when it matches the reservation', async () => {
    const key = newKeys()
    await reserve(edge, 'danylo', key)
    const wallet = newKeys()
    edge.chain.giveGenesisToken(wallet.address)
    await edge.chain.registerSkr('danylo', wallet.address, { primary: true })
    const answer = await json(
      await post(`${edge.base}/seeker/verify`, {
        wallet: await seekerSignIn(edge, wallet),
        proof: await keyProof(edge, key, 'seeker'),
      }),
    )
    assert.deepEqual(answer.skr, { name: 'danylo', matchesHandle: true })
  })

  it('checks a Seeker from a computer with a one-time code that the phone uses', async () => {
    const key = newKeys()
    await reserve(edge, 'roman_t', key)
    const issued = await post(`${edge.base}/seeker/code`, { proof: await keyProof(edge, key, 'seeker_code') })
    assert.equal(issued.status, 201)
    const code = await json(issued)
    assert.equal(code.url, `https://lunko.app/seeker#${code.code}`)
    const byCode = { kind: 'code', code: code.code }

    const moved = await transfer(edge, newKeys(), () => byCode)
    assert.equal(moved.status, 410, 'a Seeker code does not move a name')
    const empty = await post(`${edge.base}/seeker/verify`, { wallet: await seekerSignIn(edge, newKeys()), proof: byCode })
    assert.equal((await json(empty)).reason, 'no_token', 'a wallet without a token leaves the code for another try')

    const phone = newKeys()
    edge.chain.giveGenesisToken(phone.address)
    const verified = await post(`${edge.base}/seeker/verify`, { wallet: await seekerSignIn(edge, phone), proof: byCode })
    assert.equal(verified.status, 200)
    assert.equal((await json(verified)).seeker, true)
    assert.equal((await json(await fetch(`${edge.base}/reservations/handoff/${code.watch}`))).state, 'used')
    const reused = await post(`${edge.base}/seeker/verify`, { wallet: await seekerSignIn(edge, phone), proof: byCode })
    assert.equal(reused.status, 409)
    assert.equal((await json(reused)).error, 'code_used')
  })

  it('keeps a name equal to a .skr name for the wallet that owns it, on the site and in the app', async () => {
    const owner = newKeys()
    await edge.chain.registerSkr('vasyl', owner.address)
    const held = await reserve(edge, 'vasyl', newKeys())
    assert.equal(held.status, 409)
    assert.equal((await json(held)).error, 'held_for_skr')
    const stranger = await reserve(edge, 'vasyl', newKeys(), { skr: await seekerSignIn(edge, newKeys()) })
    assert.equal(stranger.status, 403)
    assert.equal((await json(stranger)).error, 'skr_not_owner')
    assert.equal((await reserve(edge, 'vasyl', newKeys(), { skr: await seekerSignIn(edge, owner) })).status, 201)

    await edge.chain.registerSkr('halyna', owner.address)
    assert.equal((await claimInApp(edge, newKeys(), 'halyna')).status, 409)
    assert.equal((await claimInApp(edge, newKeys(), 'halyna', await seekerSignIn(edge, owner))).status, 201)
  })

  it('looks at the .skr hold before it spends the visitor’s proofs', async () => {
    const owner = newKeys()
    await edge.chain.registerSkr('vasylyna', owner.address)
    const body = await reservationBody(edge, 'vasylyna', newKeys())
    const held = await post(`${edge.base}/reservations`, body)
    assert.equal(held.status, 409)
    assert.equal((await json(held)).error, 'held_for_skr')
    // The same proof-of-work and key challenge, now with the owner's sign-in: none of them was spent.
    const reserved = await post(`${edge.base}/reservations`, { ...body, skr: await seekerSignIn(edge, owner) })
    assert.equal(reserved.status, 201)
  })

  it('gives a key back the name it holds, even one equal to a .skr name, and still holds it from others', async () => {
    const owner = newKeys()
    await edge.chain.registerSkr('stepan', owner.address)
    const device = newKeys()
    assert.equal((await claimInApp(edge, device, 'stepan', await seekerSignIn(edge, owner))).status, 201)
    const again = await claimInApp(edge, device, 'stepan')
    assert.equal(again.status, 200)
    assert.deepEqual(await json(again), { handle: 'stepan', status: 'already_yours' })
    const stranger = await claimInApp(edge, newKeys(), 'stepan')
    assert.equal(stranger.status, 409)
    assert.equal((await json(stranger)).error, 'held_for_skr')
  })

  it('reports the reservation store on health and logs routes, never names, codes or keys', async () => {
    const health = await json(await fetch(`${edge.base}/health`))
    assert.deepEqual(health.reservations, { switch: 'on', openWave: 3, store: 'memory' })
    const text = edge.logs.join('\n')
    assert.ok(edge.logs.length > 50)
    for (const line of edge.logs) {
      assert.match(line, /^((GET|POST) \/[a-z/:_-]* \d{3} \d+ms|error route=\S+ \w+)$/, line)
    }
    for (const word of ['olena_k', 'taras_m', 'bohdan_p', 'iryna_s', 'vasyl', 'nonce', 'code=']) {
      assert.ok(!text.includes(word), word)
    }
  })
})

describe('Lunko Edge · a code and the reservation it was issued for', () => {
  const names = new MemoryNameStore()
  const store = new MemoryReservationStore(names, () => clock)
  let edge: Edge
  const subjectOf = (key: Keys) => nameKeySubject(Buffer.from(key.hex, 'hex'))

  before(async () => {
    edge = await startEdge({}, { names, reservations: store })
  })
  after(() => edge.close())

  it('a code that outlived its reservation does not move a later reservation of the same name', async () => {
    const holder = newKeys()
    assert.equal((await reserve(edge, 'lev_m', holder)).status, 201)
    // The holder asks for a code and deletes the reservation at once: the code lands after the delete.
    assert.equal((await post(`${edge.base}/reservations/delete`, { proof: await keyProof(edge, holder, 'delete') })).status, 200)
    const late = newCode()
    const seekerLate = newCode()
    for (const [fresh, kind] of [[late, 'transfer'], [seekerLate, 'seeker']] as const) {
      await store.addCode({
        codeHash: fresh.codeHash,
        watch: fresh.watch,
        kind,
        handle: 'lev_m',
        subject: subjectOf(holder),
        expiresAt: clock + CODE_TTL_MS,
      })
    }
    const next = newKeys()
    assert.equal((await reserve(edge, 'lev_m', next)).status, 201)

    const moved = await transfer(edge, newKeys(), () => ({ kind: 'code', code: late.code }))
    assert.equal(moved.status, 404)
    assert.equal((await json(moved)).error, 'no_reservation')
    const kept = await json(await post(`${edge.base}/reservations/status`, { proof: await keyProof(edge, next, 'status') }))
    assert.equal(kept.handle, 'lev_m', 'the name stays with the person who reserved it last')
    assert.equal(kept.seeker.verified, false)

    // The store keeps the rule on its own: handed the new holder's key, the codes are still not theirs.
    const device = keySubject(Buffer.from(newKeys().hex, 'hex'))
    assert.deepEqual(
      await store.transfer({ subject: subjectOf(next), device, deviceTag: '00000000', codeHash: late.codeHash }),
      { status: 'code_expired' },
    )
    assert.deepEqual(
      await store.verifySeeker({ subject: subjectOf(next), tokenHashes: ['ab'.repeat(32)], codeHash: seekerLate.codeHash }),
      { status: 'code_expired' },
    )
    assert.equal((await store.bySubject(subjectOf(next)))?.handle, 'lev_m')
    assert.equal((await store.code(late.codeHash))?.usedAt, null)
  })
})

type Accents = Record<'daylight' | 'twilight', { accent: Record<string, unknown> }>

/**
 * The app's token module, generated from the brand token file. Loaded from a copy marked as an ES
 * module: the app's own package is not one, and the server's type settings are not the app's.
 */
async function appTokenColors(): Promise<Accents> {
  const dir = await mkdtemp(join(tmpdir(), 'lunko-tokens-'))
  try {
    await writeFile(join(dir, 'package.json'), '{ "type": "module" }\n')
    await copyFile(new URL('../../../src/ui/tokens.generated.ts', import.meta.url), join(dir, 'tokens.ts'))
    const loaded = (await import(pathToFileURL(join(dir, 'tokens.ts')).href)) as { TOKENS: { color: Accents } }
    return loaded.TOKENS.color
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

describe('Lunko Edge · card colours', () => {
  it('takes its card colours from the brand tokens: each one an accent in Daylight and in Twilight', async () => {
    const color = await appTokenColors()
    assert.equal(new Set(COLORS).size, COLORS.length)
    for (const name of COLORS) {
      assert.ok(name in color.daylight.accent, `${name} is a Daylight accent`)
      assert.ok(name in color.twilight.accent, `${name} is a Twilight accent`)
    }
  })
})

describe('Lunko Edge · reservation limits and waves', () => {
  it('limits reservations from one address a day', async () => {
    const edge = await startEdge({ RESERVATION_LIMIT_PER_DAY: '2' })
    try {
      assert.equal((await reserve(edge, 'lena_one', newKeys())).status, 201)
      assert.equal((await reserve(edge, 'lena_two', newKeys())).status, 201)
      const third = await reserve(edge, 'lena_three', newKeys())
      assert.equal(third.status, 429)
      assert.equal((await json(third)).error, 'limit_reached')
      assert.equal((await json(await fetch(`${edge.base}/names/lena_three`))).available, true)
      clock += 24 * 60 * 60_000
      assert.equal((await reserve(edge, 'lena_three', newKeys())).status, 201, 'a new day, a new count')
    } finally {
      edge.close()
    }
  })

  it('keeps names on the site until their wave opens', async () => {
    const edge = await startEdge({ OPEN_WAVE: '0' })
    try {
      const key = newKeys()
      await reserve(edge, 'ivan_w', key)
      const answer = await json(await post(`${edge.base}/reservations/status`, { proof: await keyProof(edge, key, 'status') }))
      assert.equal(answer.waveOpen, false)
      const code = await post(`${edge.base}/reservations/transfer-code`, { proof: await keyProof(edge, key, 'transfer_code') })
      assert.equal(code.status, 409)
      assert.equal((await json(code)).error, 'wave_not_open')
      const device = newKeys()
      const direct = await transfer(edge, device, (nonce) => signedProof(key, 'transfer', nonce, { device: device.hex }))
      assert.equal(direct.status, 409)
      assert.equal((await json(direct)).error, 'wave_not_open')
    } finally {
      edge.close()
    }
  })

  it('stops holding .skr names once the hold ends', async () => {
    const edge = await startEdge({ SKR_HOLD_UNTIL: new Date(clock - 1000).toISOString() })
    try {
      await edge.chain.registerSkr('khrystia', newKeys().address)
      assert.equal((await json(await fetch(`${edge.base}/names/khrystia`))).available, true)
      assert.equal((await reserve(edge, 'khrystia', newKeys())).status, 201)
      assert.equal(edge.chain.calls(), 0, 'no mainnet lookup once the hold is over')
    } finally {
      edge.close()
    }
  })

  it('says on /health whether the .skr hold is on and until when', async () => {
    const ends = new Date(clock + 60 * 60_000).toISOString()
    const ended = new Date(clock - 1000).toISOString()
    for (const [until, expected] of [
      [undefined, { on: true, until: null }],
      [ends, { on: true, until: ends }],
      [ended, { on: false, until: ended }],
    ] as const) {
      const edge = await startEdge(until ? { SKR_HOLD_UNTIL: until } : {})
      try {
        assert.deepEqual((await json(await fetch(`${edge.base}/health`))).names.skrHold, expected)
      } finally {
        edge.close()
      }
    }
  })

  it('answers one code however mainnet fails, and does not look the name up again for a minute', async () => {
    const edge = await startEdge()
    try {
      for (const mode of ['network', 'busy', 'down', 'garbled', 'rpc_error'] as const) {
        const handle = `taras_${mode.replace('_', '')}`
        edge.chain.fail(mode)
        const check = await fetch(`${edge.base}/names/${handle}`)
        const text = await check.text()
        assert.equal(check.status, 503, mode)
        assert.equal(check.headers.get('retry-after'), '60', mode)
        assert.equal(JSON.parse(text).error, 'name_check_unavailable', mode)
        assert.ok(!/behind|maintenance|fetch failed|too many requests|service unavailable/i.test(text), text)

        // The app's claim and the site's reservation get the same answer, without a new lookup.
        const calls = edge.chain.calls()
        const claim = await claimInApp(edge, newKeys(), handle)
        assert.equal(claim.status, 503, mode)
        assert.equal((await json(claim)).error, 'name_check_unavailable', mode)
        const body = await reservationBody(edge, handle, newKeys())
        const reserved = await post(`${edge.base}/reservations`, body)
        assert.equal(reserved.status, 503, mode)
        assert.equal((await json(reserved)).error, 'name_check_unavailable', mode)
        edge.chain.fail(null)
        assert.equal((await fetch(`${edge.base}/names/${handle}`)).status, 503, `${mode}: still within the minute`)
        assert.equal(edge.chain.calls(), calls, `${mode}: no lookup within the minute`)

        clock += 61_000
        assert.deepEqual(await json(await fetch(`${edge.base}/names/${handle}`)), { handle, available: true })
        assert.ok(edge.chain.calls() > calls, `${mode}: looked up again after the minute`)
        // The 503 spent none of the visitor's proofs: the same body reserves the name now.
        assert.equal((await post(`${edge.base}/reservations`, body)).status, 201, `${mode}: proofs kept`)
      }

      // A name known to be held, claimed by its owner while mainnet is down: the owner lookup gives
      // the same answer.
      const owner = newKeys()
      await edge.chain.registerSkr('taras_held', owner.address)
      assert.equal((await json(await fetch(`${edge.base}/names/taras_held`))).reason, 'held_for_skr')
      const proof = await seekerSignIn(edge, owner)
      edge.chain.fail('down')
      const claim = await claimInApp(edge, newKeys(), 'taras_held', proof)
      assert.equal(claim.status, 503)
      assert.equal((await json(claim)).error, 'name_check_unavailable')
      edge.chain.fail(null)

      // Each failed lookup is logged once, by its kind: never the name.
      assert.deepEqual(
        edge.logs.filter((line) => line.startsWith('skr lookup failed')),
        [
          'skr lookup failed upstream_timeout',
          'skr lookup failed upstream_unavailable 429',
          'skr lookup failed upstream_unavailable 503',
          'skr lookup failed SyntaxError',
          'skr lookup failed upstream_unavailable 502',
          'skr lookup failed upstream_unavailable 503',
        ],
      )
      for (const line of edge.logs) assert.ok(!/taras/.test(line), line)
    } finally {
      edge.close()
    }
  })

  it('gives up a .skr lookup that mainnet does not answer after 5 s, well before the app does', async () => {
    assert.equal(SKR_LOOKUP_TIMEOUT_MS, 5_000)
    const edge = await startEdge()
    try {
      edge.chain.fail('hang')
      const started = performance.now()
      const check = await fetch(`${edge.base}/names/taras_hang`)
      const took = performance.now() - started
      assert.equal(check.status, 503)
      assert.equal((await json(check)).error, 'name_check_unavailable')
      assert.ok(took >= 4_500 && took < 8_000, `answered after ${Math.round(took)} ms`)
      assert.ok(edge.logs.includes('skr lookup failed upstream_timeout'))
    } finally {
      edge.chain.fail(null)
      edge.close()
    }
  })
})

describe('Lunko Edge · the reservation switch', () => {
  const production = {
    NODE_ENV: 'production',
    AUTH_CHALLENGE_SECRET: 'A'.repeat(43),
    EDGE_JWT_PRIVATE_KEY: 'x',
    NAMES_DATABASE_URL: 'postgres://edge@127.0.0.1:5432/edge',
    RPC_MAINNET_URL: MAINNET,
  }
  const reservationRoutes = [
    ['GET', '/reservations/pow'],
    ['POST', '/reservations/passkey/options'],
    ['POST', '/reservations/passkey/challenge'],
    ['POST', '/reservations'],
    ['POST', '/reservations/status'],
    ['POST', '/reservations/delete'],
    ['POST', '/reservations/transfer-code'],
    ['GET', '/reservations/handoff/w4tch'],
    ['POST', '/reservations/transfer'],
    ['GET', '/cards/c4rd'],
    ['POST', '/seeker/challenge'],
    ['POST', '/seeker/verify'],
    ['POST', '/seeker/code'],
  ] as const
  /** Edge has no such route: not a route that found nothing. */
  const missing = async (response: Response) =>
    response.status === 404 && (await json(response)).message === 'no such route'

  it('is off and opens no wave unless set, whatever NODE_ENV says, and takes only on or off', () => {
    for (const env of [{}, { NODE_ENV: 'development' }, { NODE_ENV: 'test' }, production]) {
      const { enabled, openWave } = loadConfig(env).reservations
      assert.equal(enabled, false, JSON.stringify(env.NODE_ENV))
      assert.equal(openWave, 0, JSON.stringify(env.NODE_ENV))
      assert.equal(loadConfig({ ...env, RESERVATIONS: '', OPEN_WAVE: '' }).reservations.enabled, false)
      assert.equal(loadConfig({ ...env, RESERVATIONS: 'on' }).reservations.enabled, true)
      assert.equal(loadConfig({ ...env, OPEN_WAVE: '2' }).reservations.openWave, 2)
    }
    assert.equal(loadConfig({ RESERVATIONS: 'off' }).reservations.enabled, false)
    assert.throws(() => loadConfig({ RESERVATIONS: 'yes' }), /RESERVATIONS must be on or off/)
    assert.throws(() => loadConfig({ ...production, RESERVATIONS: 'true' }), /RESERVATIONS must be on or off/)
    assert.throws(() => loadConfig({ OPEN_WAVE: '4' }), /OPEN_WAVE must be an integer 0–3/)
  })

  it('answers 404 on the Seeker challenge when nothing switched it on, and says so on /health', async () => {
    for (const nodeEnv of ['', 'development']) {
      const edge = await startEdge({ RESERVATIONS: '', OPEN_WAVE: '', NODE_ENV: nodeEnv })
      try {
        assert.ok(await missing(await post(`${edge.base}/seeker/challenge`, {})), `NODE_ENV=${nodeEnv}`)
        const health = await json(await fetch(`${edge.base}/health`))
        assert.deepEqual(
          { switch: health.reservations.switch, openWave: health.reservations.openWave },
          { switch: 'off', openWave: 0 },
        )
        assert.equal(health.production, false)
      } finally {
        edge.close()
      }
    }
    const on = await startEdge({ RESERVATIONS: 'on', OPEN_WAVE: '1' })
    try {
      const health = await json(await fetch(`${on.base}/health`))
      assert.deepEqual({ switch: health.reservations.switch, openWave: health.reservations.openWave }, { switch: 'on', openWave: 1 })
      assert.equal(await missing(await post(`${on.base}/seeker/challenge`, {})), false)
    } finally {
      on.close()
    }
  })

  it('answers 404 on every reservation, Seeker and card route while off; names, market and swap still answer', async () => {
    const edge = await startEdge({ RESERVATIONS: 'off' })
    try {
      for (const [method, path] of reservationRoutes) {
        const response =
          method === 'POST' ? await post(`${edge.base}${path}`, {}) : await fetch(`${edge.base}${path}`)
        assert.ok(await missing(response), `${method} ${path}`)
      }
      const preflight = await fetch(`${edge.base}/reservations`, {
        method: 'OPTIONS',
        headers: { origin: 'https://lunko.app', 'access-control-request-method': 'POST' },
      })
      assert.ok(await missing(preflight), 'the site is not even let to ask')
      assert.equal((await json(await fetch(`${edge.base}/names/anna_k`))).available, true)
      assert.equal((await post(`${edge.base}/names`, {})).status, 400, 'claiming a name in the app still answers')
      assert.equal((await fetch(`${edge.base}/health`)).status, 200)
      for (const path of ['/market/global', '/swap/equities']) {
        assert.equal(await missing(await fetch(`${edge.base}${path}`)), false, path)
      }
    } finally {
      edge.close()
    }
  })

  it('keeps holding a name equal to a .skr name while off: shown as held, refused to a claim', async () => {
    const edge = await startEdge({ RESERVATIONS: 'off' })
    try {
      await edge.chain.registerSkr('halyna', newKeys().address)
      assert.deepEqual(await json(await fetch(`${edge.base}/names/halyna`)), {
        handle: 'halyna',
        available: false,
        reason: 'held_for_skr',
      })
      const claim = await claimInApp(edge, newKeys(), 'halyna')
      assert.equal(claim.status, 409)
      assert.equal((await json(claim)).error, 'held_for_skr')
      // The owner's sign-in comes from a reservation route, so nobody takes the name while off.
      assert.ok(await missing(await post(`${edge.base}/seeker/challenge`, {})))
      assert.equal((await claimInApp(edge, newKeys(), 'halyna_m')).status, 201, 'a name with no .skr is claimed as usual')
    } finally {
      edge.close()
    }
  })

  it('serves the same routes when switched on', async () => {
    const edge = await startEdge({ RESERVATIONS: 'on' })
    try {
      for (const [method, path] of reservationRoutes) {
        const response =
          method === 'POST' ? await post(`${edge.base}${path}`, {}) : await fetch(`${edge.base}${path}`)
        assert.equal(await missing(response), false, `${method} ${path}`)
      }
    } finally {
      edge.close()
    }
  })
})
