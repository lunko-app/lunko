// Site reservations of @names over HTTP, end to end with the in-memory stores: the invisible bot
// check, the Name Key (a secret key or a passkey), status and sessions, cards and invites, moving a
// name to the app (the page confirms the phone that scanned its code), the Seeker check bound to one
// name and one key, the `.skr` hold, the daily limits, closed waves, the 30-day term and the sweep.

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
import { keySubject, recoverySubject, SIGNED_MESSAGE } from '../src/auth.ts'
import { loadConfig } from '../src/config.ts'
import { MemoryDeviceStore } from '../src/devices.ts'
import { MemoryNameStore } from '../src/names.ts'
import { secondsToMidnight } from '../src/network-limits.ts'
import {
  CLIENT_HASH_DAYS,
  clientBuckets,
  clientHash,
  clientNetwork,
  clientNetworks,
  CODE_TTL_MS,
  COLORS,
  MemoryReservationStore,
  nameKeySubject,
  networkHash,
  newCode,
  NO_LIMIT,
  RESERVATION_TERM_MS,
  reservationMessage,
  SESSION_TTL_MS,
  SPENT_GRACE_MS,
  TELEGRAM_CODE_TTL_MS,
  transferMessage,
  WATCH_KEEP_MS,
  type ProofBinding,
  type ReservationAction,
  type ReservationStore,
} from '../src/reservations.ts'
import { SKR_LOOKUP_TIMEOUT_MS } from '../src/reservation-routes.ts'
import { seekerStatement, signInMessageText, type WalletChallenge } from '../src/siws.ts'
import { powCounterMax, rampFactor } from '../src/pow.ts'
import { TELEGRAM_BUDGET_MS, type SweepReport } from '../src/sweep.ts'
import { sendTelegramMessage, setupTelegramBot, TELEGRAM_PROFILE, TELEGRAM_TEXT } from '../src/telegram.ts'
import { MemoryWalletStore } from '../src/wallets.ts'
import { fakeMainnet, MAINNET, newKeys, signWith, type Keys } from './fake-mainnet.ts'
import { startFakeTelegram, type FakeTelegram } from './fake-telegram.ts'
import { SoftPasskey } from './soft-passkey.ts'
import { healthReport, REPORT_ENV } from './health-report.ts'

// The proof of work is checked against the real clock too, so the test clock starts now and only
// moves forward.
let clock = Date.now()

const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/

const post = (url: string, body: unknown) =>
  fetch(url, { body: JSON.stringify(body), headers: { 'content-type': 'application/json' }, method: 'POST' })

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const json = async (response: Response): Promise<any> => response.json()

/** "Is this name free?", asked as the app and the site ask it: the name in a JSON body, never in the path. */
const nameCheck = (base: string, handle: string) =>
  fetch(`${base}/names/check`, {
    body: JSON.stringify({ handle }),
    headers: { 'content-type': 'application/json' },
    method: 'POST',
  })

interface Edge {
  base: string
  chain: ReturnType<typeof fakeMainnet>
  logs: string[]
  sweep: () => Promise<SweepReport>
  close: () => void
}

async function startEdge(
  env: Record<string, string> = {},
  stores: { devices?: MemoryDeviceStore; names?: MemoryNameStore; reservations?: ReservationStore } = {},
): Promise<Edge> {
  const chain = fakeMainnet()
  const logs: string[] = []
  const config = loadConfig({
    POW_COST: '100',
    POW_COUNTER_MAX: '10',
    RATE_LIMIT_PER_MINUTE: '100000',
    RESERVATION_LIMIT_PER_DAY: '1000',
    RESERVATION_CAP_PER_DAY_V4: '1000',
    RESERVATION_RAMP_V4_24: '1000',
    RESERVATION_RAMP_V6_56: '1000',
    RESERVATION_RAMP_V6_48: '1000',
    // The client address comes from x-real-ip where a test sends one, so a test can play several networks.
    TRUST_PROXY: '1',
    RPC_MAINNET_URL: MAINNET,
    // Reservations are off unless switched on; these tests are about them, so they switch them on.
    RESERVATIONS: 'on',
    OPEN_WAVE: '3',
    ...env,
  })
  const app = createEdgeApp(config, {
    ...(stores.devices ? { devices: stores.devices } : {}),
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
    sweep: () => app.sweep(),
    close: () => server.close(),
  }
}

async function deviceChallenge(edge: Edge): Promise<string> {
  return (await json(await post(`${edge.base}/auth/challenge`, {}))).nonce as string
}

/** A proof-of-work challenge as the site fetches it, from the client address `ip` if one is given. */
async function powChallenge(edge: Edge, ip?: string): Promise<Challenge> {
  return (await json(
    await fetch(`${edge.base}/reservations/pow`, ip ? { headers: { 'x-real-ip': ip } } : {}),
  )) as Challenge
}

/** How many times the usual work a challenge asks for, as Edge signed it into the challenge. */
const workOf = (challenge: Challenge) => Number((challenge.parameters.data as { work?: number } | undefined)?.work)

/** Solves a challenge the way the site does in the background. */
async function solved(challenge: Challenge): Promise<string> {
  const solution = await solveChallenge({ challenge, deriveKey })
  assert.ok(solution)
  return Buffer.from(JSON.stringify({ challenge, solution }), 'utf8').toString('base64')
}

/** Solves the invisible check the way the site does in the background, from `ip` if one is given. */
async function pow(edge: Edge, ip?: string): Promise<string> {
  return solved(await powChallenge(edge, ip))
}

/** What a secret Name Key sends for one action. */
function signedProof(key: Keys, action: ReservationAction, nonce: string, extra: ProofBinding = {}) {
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

/**
 * The body of a reservation: a fresh proof-of-work (fetched from `ip`, as the browser that sends it
 * would) and the key's signature over a fresh challenge.
 */
async function reservationBody(
  edge: Edge,
  handle: string,
  key: Keys,
  extra: Record<string, unknown> = {},
  ip?: string,
) {
  const nonce = await deviceChallenge(edge)
  return {
    handle,
    color: 'lime',
    pow: await pow(edge, ip),
    key: signedProof(key, 'reserve', nonce, { handle }),
    ...extra,
  }
}

async function reserve(edge: Edge, handle: string, key: Keys, extra: Record<string, unknown> = {}) {
  return post(`${edge.base}/reservations`, await reservationBody(edge, handle, key, extra))
}

/** A reservation from the client address `ip` (a test Edge trusts x-real-ip). */
async function reserveFrom(edge: Edge, ip: string, handle: string, key: Keys, extra: Record<string, unknown> = {}) {
  return fetch(`${edge.base}/reservations`, {
    body: JSON.stringify(await reservationBody(edge, handle, key, extra, ip)),
    headers: { 'content-type': 'application/json', 'x-real-ip': ip },
    method: 'POST',
  })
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

/** The app's claim of a new @name from the client address `ip`, with a solved proof of work if one is given. */
async function claimFrom(edge: Edge, ip: string, device: Keys, handle: string, pow?: string) {
  const nonce = await deviceChallenge(edge)
  return fetch(`${edge.base}/names`, {
    body: JSON.stringify({
      handle,
      nonce,
      publicKey: device.hex,
      signature: signWith(device, SIGNED_MESSAGE.nameClaim(handle, nonce)).toString('hex'),
      ...(pow ? { pow } : {}),
    }),
    headers: { 'content-type': 'application/json', 'x-real-ip': ip },
    method: 'POST',
  })
}

/** The proof of work of a new @name, as the app asks for it from the client address `ip`. */
async function namePow(edge: Edge, ip: string): Promise<Challenge> {
  return (await json(await fetch(`${edge.base}/names/pow`, { headers: { 'x-real-ip': ip } }))) as Challenge
}

function signInWith(challenge: WalletChallenge, wallet: Keys) {
  const message = signInMessageText(challenge, wallet.address)
  return {
    address: wallet.address,
    message: Buffer.from(message, 'utf8').toString('base64'),
    signature: signWith(wallet, message).toString('base64'),
  }
}

/** A Seeker sign-in for one name and the key that will use it: `for` names the key, or a session or code. */
async function seekerChallenge(edge: Edge, handle: string | undefined, target: Record<string, unknown>) {
  return post(`${edge.base}/seeker/challenge`, { ...(handle ? { handle } : {}), for: target })
}

async function seekerSignIn(edge: Edge, wallet: Keys, handle: string | undefined, target: Record<string, unknown>) {
  const challenge = await seekerChallenge(edge, handle, target)
  assert.equal(challenge.status, 200)
  return signInWith((await json(challenge)) as WalletChallenge, wallet)
}

/** The sign-in is for this secret Name Key, or for this device key in the app. */
const forKey = (key: Keys) => ({ kind: 'key', publicKey: key.hex })
const forDevice = (device: Keys) => ({ kind: 'device', publicKey: device.hex })

/** The page with the Name Key answers the phone that scanned its transfer code. */
const confirmMove = (edge: Edge, proof: unknown, watch: string, accept: unknown = true) =>
  post(`${edge.base}/reservations/transfer/confirm`, { proof, watch, accept })

async function transferCode(edge: Edge, key: Keys) {
  return json(
    await post(`${edge.base}/reservations/transfer-code`, { proof: await keyProof(edge, key, 'transfer_code') }),
  )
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
    assert.deepEqual(await json(await nameCheck(edge.base, 'olena_free')), {
      handle: 'olena_free',
      available: true,
    })
    assert.equal((await reserve(edge, 'olena_k', newKeys())).status, 201)
    assert.deepEqual(await json(await nameCheck(edge.base, 'olena_k')), {
      handle: 'olena_k',
      available: false,
      reason: 'taken',
    })
    assert.deepEqual(await json(await nameCheck(edge.base, '@O1ENA_K')), {
      handle: 'o1ena_k',
      available: false,
      reason: 'look_alike',
    })
    assert.deepEqual(await json(await nameCheck(edge.base, 'supp0rt')), {
      handle: 'supp0rt',
      available: false,
      reason: 'reserved',
      group: 'service',
    })
    assert.equal((await json(await nameCheck(edge.base, 'my_lunko'))).group, 'service')
    assert.equal((await json(await nameCheck(edge.base, 'b1tc0in'))).group, 'crypto_finance')
    for (const [name, rule] of [
      ['abc', 'length'],
      ['9lives', 'start'],
      ['olena__k', 'double_underscore'],
      ['olena_', 'end'],
      ['олена', 'characters'],
    ] as const) {
      const response = await nameCheck(edge.base, name)
      assert.equal(response.status, 400, name)
      const body = await json(response)
      assert.equal(body.error, 'invalid_handle')
      assert.equal(body.rule, rule, name)
    }
    await edge.chain.registerSkr('mariana', newKeys().address)
    assert.equal((await json(await nameCheck(edge.base, 'mariana'))).reason, 'held_for_skr')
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
    assert.equal(answer.moveBy, null, 'the term starts once the sweep sees the wave open')
    assert.deepEqual(answer.seeker, { verified: false, verifiedAt: null })
    assert.deepEqual(answer.telegram, { connected: false })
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
    const { options: request } = await json(
      await post(`${edge.base}/reservations/passkey/challenge`, { action: 'status' }),
    )
    const elsewhere = { kind: 'passkey', response: passkey.authenticate(request, 'https://lunko.example') }
    assert.equal((await post(status(), { proof: elsewhere })).status, 401, 'another site cannot use the passkey')
    assert.equal((await post(status(), { proof: await passkeyProof(edge, new SoftPasskey(), 'status') })).status, 404)

    const forged = `${answer.session.token.split('.').slice(0, 2).join('.')}.${'A'.repeat(43)}`
    assert.equal(
      (await json(await post(status(), { proof: { kind: 'session', token: forged } }))).error,
      'invalid_session',
    )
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
      assert.equal(
        (await reserveFrom(edge, `198.51.${100 + index}.7`, name, newKeys(), { referrer: card })).status,
        201,
      )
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
    // Only a fresh proof of the Name Key deletes: not a session left open on a shared screen.
    const { session } = await json(await post(status(), { proof: await keyProof(edge, key, 'status') }))
    const bySession = await post(`${edge.base}/reservations/delete`, {
      proof: { kind: 'session', token: session.token },
    })
    assert.equal(bySession.status, 400)
    assert.equal((await json(bySession)).error, 'invalid_proof')
    const deleted = await post(`${edge.base}/reservations/delete`, { proof: await keyProof(edge, key, 'delete') })
    assert.deepEqual(await json(deleted), { deleted: true })
    assert.equal((await json(await nameCheck(edge.base, 'oksana_v'))).available, true)
    assert.equal((await json(await nameCheck(edge.base, 'oksana_w'))).available, false)
    const twice = await post(`${edge.base}/reservations/delete`, { proof: await keyProof(edge, key, 'delete') })
    assert.equal(twice.status, 404)
  })

  it('moves a name to the app with a QR code once the page with the Name Key confirms the phone', async () => {
    const key = newKeys()
    await reserve(edge, 'bohdan_p', key)
    const issued = await post(`${edge.base}/reservations/transfer-code`, {
      proof: await keyProof(edge, key, 'transfer_code'),
    })
    assert.equal(issued.status, 201)
    const code = await json(issued)
    assert.match(code.code, /^[A-Za-z0-9_-]{22}$/)
    assert.equal(code.url, `https://lunko.app/move#${code.code}`)
    assert.match(code.watch, /^[A-Za-z0-9_-]{16}$/)
    assert.equal(Date.parse(code.expiresAt) - clock, 120_000)
    // The watch token goes in a JSON body only: there is no path form to put it in a request log.
    assert.equal((await fetch(`${edge.base}/reservations/handoff/${code.watch}`)).status, 404)
    const watch = async () => json(await post(`${edge.base}/reservations/handoff`, { watch: code.watch }))
    assert.deepEqual(await watch(), { state: 'waiting', usedAt: null, device: null, expiresAt: code.expiresAt })
    for (const body of [{}, { watch: 'w4tch' }, { watch: `${code.watch}x` }, null]) {
      const unknown = await post(`${edge.base}/reservations/handoff`, body)
      assert.equal(unknown.status, 404, JSON.stringify(body))
      assert.equal((await json(unknown)).error, 'not_found')
    }
    const early = await confirmMove(edge, await keyProof(edge, key, 'transfer_confirm'), code.watch)
    assert.equal(early.status, 409)
    assert.equal((await json(early)).error, 'not_scanned')

    // The phone scans: it waits for the page, and the page shows which phone it is.
    const device = newKeys()
    clock += 30_000
    const byCode = () => ({ kind: 'code', code: code.code })
    const scanned = await transfer(edge, device, byCode)
    assert.equal(scanned.status, 202)
    assert.deepEqual(await json(scanned), {
      status: 'waiting_confirmation',
      handle: 'bohdan_p',
      device: deviceTagOf(device),
      expiresAt: new Date(clock + 120_000).toISOString(),
    })
    const shown = await watch()
    assert.equal(shown.state, 'confirm')
    assert.equal(shown.device, deviceTagOf(device))
    assert.equal((await transfer(edge, device, byCode)).status, 202, 'the phone asks again and still waits')
    const stranger = await transfer(edge, newKeys(), byCode)
    assert.equal(stranger.status, 409, 'another phone cannot take a scanned code')
    assert.equal((await json(stranger)).error, 'code_used')
    assert.equal((await json(await nameCheck(edge.base, 'bohdan_p'))).reason, 'taken')
    assert.equal(
      (await confirmMove(edge, await keyProof(edge, key, 'status'), code.watch)).status,
      401,
      'a proof signed for another action confirms nothing',
    )

    // The page confirms with a fresh proof of the Name Key: a session left open on a screen is not enough.
    const { session } = await json(await post(status(), { proof: await keyProof(edge, key, 'status') }))
    const bySession = await confirmMove(edge, { kind: 'session', token: session.token }, code.watch)
    assert.equal(bySession.status, 400)
    assert.equal((await json(bySession)).error, 'invalid_proof')
    assert.equal((await json(await nameCheck(edge.base, 'bohdan_p'))).reason, 'taken', 'nothing moved')
    const confirmed = await confirmMove(edge, await keyProof(edge, key, 'transfer_confirm'), code.watch)
    assert.equal(confirmed.status, 200)
    const answer = await json(confirmed)
    assert.equal(answer.status, 'transferred')
    assert.equal(answer.handle, 'bohdan_p')
    assert.equal(answer.device, deviceTagOf(device))
    assert.equal(answer.founder, true)

    // The phone hears it on its next ask, with the founder number the name keeps.
    const moved = await transfer(edge, device, byCode)
    assert.equal(moved.status, 200)
    assert.deepEqual(await json(moved), {
      handle: 'bohdan_p',
      memberNo: answer.memberNo,
      founder: true,
      status: 'transferred',
    })
    const watched = await watch()
    assert.equal(watched.state, 'used')
    assert.equal(watched.device, deviceTagOf(device))
    assert.match(watched.usedAt, ISO)

    // The name is the device's now, the code and the Name Key are done.
    assert.deepEqual(await json(await claimInApp(edge, device, 'bohdan_p')), {
      handle: 'bohdan_p',
      status: 'already_yours',
    })
    const reused = await transfer(edge, newKeys(), byCode)
    assert.equal(reused.status, 409)
    assert.equal((await json(reused)).error, 'code_used')
    assert.equal((await post(status(), { proof: await keyProof(edge, key, 'status') })).status, 404)
  })

  it('moves nothing when the page declines the phone, and no phone can use that code again', async () => {
    const key = newKeys()
    await reserve(edge, 'bohdan_d', key)
    const code = await transferCode(edge, key)
    const byCode = () => ({ kind: 'code', code: code.code })
    const device = newKeys()
    assert.equal((await transfer(edge, device, byCode)).status, 202)
    const proof = await keyProof(edge, key, 'transfer_confirm')
    const unsure = await confirmMove(edge, proof, code.watch, 'yes')
    assert.equal((await json(unsure)).error, 'invalid_accept')
    const declined = await confirmMove(edge, proof, code.watch, false)
    assert.equal(declined.status, 200)
    assert.deepEqual(await json(declined), { status: 'declined', device: deviceTagOf(device) })
    assert.equal((await json(await post(`${edge.base}/reservations/handoff`, { watch: code.watch }))).state, 'declined')
    const told = await transfer(edge, device, byCode)
    assert.equal(told.status, 409)
    assert.equal((await json(told)).error, 'code_declined')
    assert.equal((await json(await transfer(edge, newKeys(), byCode))).error, 'code_used')
    const again = await confirmMove(edge, await keyProof(edge, key, 'transfer_confirm'), code.watch, true)
    assert.equal((await json(again)).error, 'code_used')
    assert.equal(
      (await post(status(), { proof: await keyProof(edge, key, 'status') })).status,
      200,
      'the reservation stays',
    )
  })

  it('gives no reserved name to a phone that joined another account before the page confirmed', async () => {
    const devices = new MemoryDeviceStore(() => clock)
    const own = await startEdge({}, { devices })
    try {
      const key = newKeys()
      assert.equal((await reserve(own, 'nadia_p', key)).status, 201)
      const code = await transferCode(own, key)
      const phone = newKeys()
      assert.equal((await transfer(own, phone, () => ({ kind: 'code', code: code.code }))).status, 202)
      // Before the page answers, the phone joins an account it found by a recovery key.
      const account = keySubject(Buffer.from(newKeys().hex, 'hex'))
      const recovery = recoverySubject(Buffer.from(newKeys().hex, 'hex'))
      assert.equal(await devices.setRecovery({ account, recovery, device: account, next: null }), 'set')
      assert.equal(await devices.addDevice(account, keySubject(Buffer.from(phone.hex, 'hex'))), 'added')
      const confirmed = await confirmMove(own, await keyProof(own, key, 'transfer_confirm'), code.watch)
      assert.equal(confirmed.status, 409)
      assert.equal((await json(confirmed)).error, 'key_has_name')
      const kept = await post(`${own.base}/reservations/status`, { proof: await keyProof(own, key, 'status') })
      assert.equal(kept.status, 200, 'the reservation stays with its Name Key')
    } finally {
      own.close()
    }
  })

  it('moves a name with the Name Key itself, bound to the receiving device', async () => {
    const key = newKeys()
    await reserve(edge, 'marta_l', key)
    const device = newKeys()
    const wrongDevice = await transfer(edge, device, (nonce) =>
      signedProof(key, 'transfer', nonce, { device: newKeys().hex }),
    )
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

  it('does not move a name to a device that already has one, and keeps the code for another phone', async () => {
    const device = newKeys()
    assert.equal((await claimInApp(edge, device, 'pavlo_app')).status, 201)
    const passkey = new SoftPasskey()
    assert.equal((await registerPasskey(edge, passkey, 'pavlo_site')).status, 201)
    const code = await json(
      await post(`${edge.base}/reservations/transfer-code`, {
        proof: await passkeyProof(edge, passkey, 'transfer_code'),
      }),
    )
    const byCode = () => ({ kind: 'code', code: code.code })
    const refused = await transfer(edge, device, byCode)
    assert.equal(refused.status, 409)
    assert.equal((await json(refused)).error, 'key_has_name')
    assert.equal((await json(await post(`${edge.base}/reservations/handoff`, { watch: code.watch }))).state, 'waiting')
    const phone = newKeys()
    assert.equal((await transfer(edge, phone, byCode)).status, 202)
    const confirmed = await confirmMove(edge, await passkeyProof(edge, passkey, 'transfer_confirm'), code.watch)
    assert.equal(confirmed.status, 200)
    assert.equal((await json(await transfer(edge, phone, byCode))).handle, 'pavlo_site')
  })

  it('lets a QR code expire after two minutes, and gives a scanned one two minutes from the scan', async () => {
    const key = newKeys()
    await reserve(edge, 'yurii_d', key)
    const code = await transferCode(edge, key)
    const handoff = () => post(`${edge.base}/reservations/handoff`, { watch: code.watch })
    clock += 121_000
    assert.equal((await json(await handoff())).state, 'expired')
    const late = await transfer(edge, newKeys(), () => ({ kind: 'code', code: code.code }))
    assert.equal(late.status, 410)
    assert.equal((await json(late)).error, 'code_expired')
    assert.equal((await json(await nameCheck(edge.base, 'yurii_d'))).reason, 'taken')
    clock += 10 * 60_000
    assert.equal((await handoff()).status, 404, 'the watcher forgets the code ten minutes after it expired')

    const next = await transferCode(edge, key)
    clock += 110_000
    assert.equal((await transfer(edge, newKeys(), () => ({ kind: 'code', code: next.code }))).status, 202)
    clock += 115_000
    assert.equal((await confirmMove(edge, await keyProof(edge, key, 'transfer_confirm'), next.watch)).status, 200)
  })

  it('verifies a Seeker with a Genesis Token: wave 1, one token for one reservation', async () => {
    const first = newKeys()
    const second = newKeys()
    await reserve(edge, 'sofia_r', first)
    await reserve(edge, 'sofia_q', second)
    const wallet = newKeys()
    const verify = `${edge.base}/seeker/verify`

    const noToken = await post(verify, {
      wallet: await seekerSignIn(edge, wallet, 'sofia_r', forKey(first)),
      proof: await keyProof(edge, first, 'seeker'),
    })
    assert.deepEqual(await json(noToken), { seeker: false, reason: 'no_token' })

    edge.chain.giveGenesisToken(wallet.address)
    const challenge = (await json(await seekerChallenge(edge, 'sofia_r', forKey(first)))) as WalletChallenge
    assert.equal(challenge.statement, seekerStatement('sofia_r'))
    assert.equal(challenge.statement, 'Verify Seeker for @sofia_r on LUNKO. This is a signature, not a transfer.')
    assert.equal(challenge.domain, 'lunko.app')
    // A sign-in for one name or one key serves no other.
    for (const [name, key, prover] of [
      ['sofia_q', first, first],
      ['sofia_r', newKeys(), first],
      ['sofia_r', first, second],
    ] as const) {
      const misused = await post(verify, {
        wallet: await seekerSignIn(edge, wallet, name, forKey(key)),
        proof: await keyProof(edge, prover, 'seeker'),
      })
      assert.equal(misused.status, 401, `${name}`)
      assert.equal((await json(misused)).error, 'invalid_nonce')
    }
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

    const twin = await post(verify, {
      wallet: await seekerSignIn(edge, wallet, 'sofia_q', forKey(second)),
      proof: await keyProof(edge, second, 'seeker'),
    })
    assert.equal(twin.status, 409)
    assert.equal((await json(twin)).error, 'token_in_use')

    // A sign-in made to bind a wallet in the app is not a Seeker check.
    const bind = (await json(await post(`${edge.base}/wallet/challenge`, {}))) as WalletChallenge
    const wrongPurpose = await post(verify, {
      wallet: signInWith(bind, newKeys()),
      proof: await keyProof(edge, second, 'seeker'),
    })
    assert.equal(wrongPurpose.status, 401)

    // The challenge says which name and which key it is for.
    for (const body of [{}, { handle: 'sofia_r' }, { handle: 'sofia_r', for: { kind: 'email' } }]) {
      const refused = await post(`${edge.base}/seeker/challenge`, body)
      assert.equal(refused.status, 400, JSON.stringify(body))
      assert.equal((await json(refused)).error, 'invalid_for')
    }
    assert.equal((await seekerChallenge(edge, undefined, forKey(first))).status, 400, 'a key brings its name')
  })

  it('names the wallet .skr name when it matches the reservation', async () => {
    const key = newKeys()
    await reserve(edge, 'danylo', key)
    const wallet = newKeys()
    edge.chain.giveGenesisToken(wallet.address)
    await edge.chain.registerSkr('danylo', wallet.address, { primary: true })
    const answer = await json(
      await post(`${edge.base}/seeker/verify`, {
        wallet: await seekerSignIn(edge, wallet, 'danylo', forKey(key)),
        proof: await keyProof(edge, key, 'seeker'),
      }),
    )
    assert.deepEqual(answer.skr, { name: 'danylo', matchesHandle: true })
  })

  it('spends a Genesis Token for good: after a move or a delete it gives wave 1 to no other reservation', async () => {
    const verify = `${edge.base}/seeker/verify`
    const wallet = newKeys()
    edge.chain.giveGenesisToken(wallet.address)
    const seeker = (key: Keys, handle: string) =>
      seekerSignIn(edge, wallet, handle, forKey(key)).then(async (signIn) =>
        post(verify, { wallet: signIn, proof: await keyProof(edge, key, 'seeker') }),
      )
    const first = newKeys()
    await reserve(edge, 'iryna_g1', first)
    assert.equal((await seeker(first, 'iryna_g1')).status, 200)
    const again = await seeker(first, 'iryna_g1')
    assert.equal(again.status, 200, 'the same reservation checks again with its own token')
    // The reservation moves to the app: its token stays spent.
    const device = newKeys()
    const moved = await transfer(edge, device, (nonce) => signedProof(first, 'transfer', nonce, { device: device.hex }))
    assert.equal(moved.status, 200)
    const second = newKeys()
    await reserve(edge, 'iryna_g2', second)
    const reused = await seeker(second, 'iryna_g2')
    assert.equal(reused.status, 409)
    assert.equal((await json(reused)).error, 'token_in_use')
    assert.equal(
      (await json(await post(`${edge.base}/reservations/status`, { proof: await keyProof(edge, second, 'status') })))
        .wave,
      3,
    )
    // Nor does a delete free it.
    const third = newKeys()
    await reserve(edge, 'iryna_g3', third)
    const other = newKeys()
    edge.chain.giveGenesisToken(other.address)
    const signIn = await seekerSignIn(edge, other, 'iryna_g3', forKey(third))
    assert.equal((await post(verify, { wallet: signIn, proof: await keyProof(edge, third, 'seeker') })).status, 200)
    await post(`${edge.base}/reservations/delete`, { proof: await keyProof(edge, third, 'delete') })
    const fourth = newKeys()
    await reserve(edge, 'iryna_g4', fourth)
    const afterDelete = await post(verify, {
      wallet: await seekerSignIn(edge, other, 'iryna_g4', forKey(fourth)),
      proof: await keyProof(edge, fourth, 'seeker'),
    })
    assert.equal((await json(afterDelete)).error, 'token_in_use')
  })

  it('forgets spent tokens and network hashes 30 days after the last wave opened, by the sweep', async () => {
    const names = new MemoryNameStore()
    const reservations = new MemoryReservationStore(names, () => clock)
    const waiting = await startEdge({ OPEN_WAVE: '2' }, { names, reservations })
    const last = await startEdge({ OPEN_WAVE: '3' }, { names, reservations })
    try {
      const wallet = newKeys()
      waiting.chain.giveGenesisToken(wallet.address)
      last.chain.giveGenesisToken(wallet.address)
      const verifyOn = async (on: Edge, key: Keys, handle: string) =>
        post(`${on.base}/seeker/verify`, {
          wallet: await seekerSignIn(on, wallet, handle, forKey(key)),
          proof: await keyProof(on, key, 'seeker'),
        })
      const first = newKeys()
      await reserve(waiting, 'iryna_p1', first)
      assert.equal((await verifyOn(waiting, first, 'iryna_p1')).status, 200)
      await post(`${waiting.base}/reservations/delete`, { proof: await keyProof(waiting, first, 'delete') })
      const second = newKeys()
      await reserve(waiting, 'iryna_p2', second)
      assert.equal((await verifyOn(waiting, second, 'iryna_p2')).status, 409, 'spent')
      assert.equal((await waiting.sweep()).purged, 0, 'wave 3 has not opened')
      clock += 40 * 86_400_000
      assert.equal((await waiting.sweep()).purged, 0, 'still not, however long it waits')

      const opened = clock
      assert.equal((await last.sweep()).purged, 0, 'the last wave opens now')
      clock = opened + RESERVATION_TERM_MS - 1000
      assert.equal((await last.sweep()).purged, 0, 'kept until 30 days after it opened')
      clock = opened + RESERVATION_TERM_MS + 1000
      const third = newKeys()
      const { card } = await json(await reserve(last, 'iryna_p3', third))
      const purge = await last.sweep()
      assert.ok(purge.purged >= 2, `the token and the network hashes go (${purge.purged})`)
      assert.ok(last.logs.some((line) => /^sweep .* purged=\d+ /.test(line)))
      assert.equal((await last.sweep()).purged, 0, 'nothing is left to forget')
      assert.equal((await verifyOn(last, third, 'iryna_p3')).status, 200, 'the token is no longer remembered')
      // Its network hash gone, an invite from the same network counts again.
      assert.equal((await reserve(last, 'iryna_p4', newKeys(), { referrer: card })).status, 201)
      const invites = (
        await json(await post(`${last.base}/reservations/status`, { proof: await keyProof(last, third, 'status') }))
      ).invites
      assert.equal(invites, 1)
    } finally {
      waiting.close()
      last.close()
    }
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
    // The phone asks the challenge with the code: it brings the reservation's own name and key.
    const challenge = (await json(await seekerChallenge(edge, undefined, byCode))) as WalletChallenge
    assert.equal(challenge.statement, seekerStatement('roman_t'))
    const empty = await post(`${edge.base}/seeker/verify`, { wallet: signInWith(challenge, newKeys()), proof: byCode })
    assert.equal((await json(empty)).reason, 'no_token', 'a wallet without a token leaves the code for another try')

    const phone = newKeys()
    edge.chain.giveGenesisToken(phone.address)
    const spare = await seekerSignIn(edge, phone, undefined, byCode)
    const verified = await post(`${edge.base}/seeker/verify`, {
      wallet: await seekerSignIn(edge, phone, undefined, byCode),
      proof: byCode,
    })
    assert.equal(verified.status, 200)
    assert.equal((await json(verified)).seeker, true)
    assert.equal((await json(await post(`${edge.base}/reservations/handoff`, { watch: code.watch }))).state, 'used')
    const reused = await post(`${edge.base}/seeker/verify`, { wallet: spare, proof: byCode })
    assert.equal(reused.status, 409)
    assert.equal((await json(reused)).error, 'code_used')
    assert.equal((await json(await seekerChallenge(edge, undefined, byCode))).error, 'code_used')
  })

  it('keeps a name equal to a .skr name for the wallet that owns it, on the site and in the app', async () => {
    const owner = newKeys()
    await edge.chain.registerSkr('vasyl', owner.address)
    const held = await reserve(edge, 'vasyl', newKeys())
    assert.equal(held.status, 409)
    assert.equal((await json(held)).error, 'held_for_skr')
    const visitor = newKeys()
    const stranger = await reserve(edge, 'vasyl', visitor, {
      skr: await seekerSignIn(edge, newKeys(), 'vasyl', forKey(visitor)),
    })
    assert.equal(stranger.status, 403)
    assert.equal((await json(stranger)).error, 'skr_not_owner')
    // The owner's sign-in for one key does not hand the name to another key.
    const lent = await reserve(edge, 'vasyl', newKeys(), {
      skr: await seekerSignIn(edge, owner, 'vasyl', forKey(newKeys())),
    })
    assert.equal(lent.status, 401)
    assert.equal((await json(lent)).error, 'invalid_nonce')
    const mine = newKeys()
    assert.equal(
      (await reserve(edge, 'vasyl', mine, { skr: await seekerSignIn(edge, owner, 'vasyl', forKey(mine)) })).status,
      201,
    )

    await edge.chain.registerSkr('halyna', owner.address)
    assert.equal((await claimInApp(edge, newKeys(), 'halyna')).status, 409)
    const phone = newKeys()
    const other = await claimInApp(
      edge,
      newKeys(),
      'halyna',
      await seekerSignIn(edge, owner, 'halyna', forDevice(phone)),
    )
    assert.equal(other.status, 401, 'a sign-in for one phone does not serve another')
    assert.equal(
      (await claimInApp(edge, phone, 'halyna', await seekerSignIn(edge, owner, 'halyna', forDevice(phone)))).status,
      201,
    )
  })

  it('looks at the .skr hold before it spends the visitor’s proofs', async () => {
    const owner = newKeys()
    await edge.chain.registerSkr('vasylyna', owner.address)
    const key = newKeys()
    const body = await reservationBody(edge, 'vasylyna', key)
    const held = await post(`${edge.base}/reservations`, body)
    assert.equal(held.status, 409)
    assert.equal((await json(held)).error, 'held_for_skr')
    // The same proof-of-work and key challenge, now with the owner's sign-in: none of them was spent.
    const reserved = await post(`${edge.base}/reservations`, {
      ...body,
      skr: await seekerSignIn(edge, owner, 'vasylyna', forKey(key)),
    })
    assert.equal(reserved.status, 201)
  })

  it('gives a key back the name it holds, even one equal to a .skr name, and still holds it from others', async () => {
    const owner = newKeys()
    await edge.chain.registerSkr('stepan', owner.address)
    const device = newKeys()
    assert.equal(
      (await claimInApp(edge, device, 'stepan', await seekerSignIn(edge, owner, 'stepan', forDevice(device)))).status,
      201,
    )
    const again = await claimInApp(edge, device, 'stepan')
    assert.equal(again.status, 200)
    assert.deepEqual(await json(again), { handle: 'stepan', status: 'already_yours' })
    const stranger = await claimInApp(edge, newKeys(), 'stepan')
    assert.equal(stranger.status, 409)
    assert.equal((await json(stranger)).error, 'held_for_skr')
  })

  it('reports the reservation store on health and logs routes, never names, codes or keys', async () => {
    // Without the scheduler secret there is no full report at all; with it, the sweep is scheduled.
    assert.deepEqual(Object.keys(await json(await fetch(`${edge.base}/health`))).sort(), ['status', 'version'])
    const reported = await startEdge(REPORT_ENV)
    try {
      assert.deepEqual((await healthReport(reported.base)).reservations, {
        switch: 'on',
        openWave: 3,
        store: 'memory',
        telegram: 'not_ready',
        sweep: 'scheduled',
      })
    } finally {
      reported.close()
    }
    const text = edge.logs.join('\n')
    assert.ok(edge.logs.length > 50)
    for (const line of edge.logs) {
      assert.match(
        line,
        /^((GET|POST) (\/[a-z/:_-]*|unmatched) \d{3} \d+ms|error route=\S+ \w+|reservation moved by code)$/,
        line,
      )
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
    assert.equal(
      (await post(`${edge.base}/reservations/delete`, { proof: await keyProof(edge, holder, 'delete') })).status,
      200,
    )
    const late = newCode()
    const seekerLate = newCode()
    for (const [fresh, kind] of [
      [late, 'transfer'],
      [seekerLate, 'seeker'],
    ] as const) {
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
    const seekerSign = await seekerChallenge(edge, undefined, { kind: 'code', code: seekerLate.code })
    assert.equal(seekerSign.status, 404, 'nor does it sign a Seeker in for the new holder')
    const kept = await json(
      await post(`${edge.base}/reservations/status`, { proof: await keyProof(edge, next, 'status') }),
    )
    assert.equal(kept.handle, 'lev_m', 'the name stays with the person who reserved it last')
    assert.equal(kept.seeker.verified, false)

    // The store keeps the rule on its own: handed the new holder's key, the codes are still not theirs.
    const device = keySubject(Buffer.from(newKeys().hex, 'hex'))
    assert.deepEqual(
      await store.scan({
        codeHash: late.codeHash,
        subject: subjectOf(next),
        handle: 'lev_m',
        device,
        deviceTag: '00000000',
      }),
      { status: 'code_expired' },
    )
    assert.deepEqual(
      await store.scan({
        codeHash: late.codeHash,
        subject: subjectOf(holder),
        handle: 'lev_m',
        device,
        deviceTag: '00000000',
      }),
      { status: 'code_expired' },
    )
    assert.deepEqual(
      await store.verifySeeker({
        subject: subjectOf(next),
        tokenHashes: ['ab'.repeat(32)],
        codeHash: seekerLate.codeHash,
      }),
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

describe('Lunko Edge · the backup Name Key of a passkey reservation', () => {
  const token = `7000000002:${'B'.repeat(35)}`
  const secret = `s3cr3t_${'b'.repeat(33)}`
  let telegram: FakeTelegram
  let edge: Edge
  const route = () => `${edge.base}/reservations/backup-key`
  const status = (proof: unknown) => post(`${edge.base}/reservations/status`, { proof })

  before(async () => {
    telegram = await startFakeTelegram()
    edge = await startEdge({
      TELEGRAM_BOT_TOKEN: token,
      TELEGRAM_WEBHOOK_SECRET: secret,
      TELEGRAM_API_URL: telegram.url,
    })
  })
  after(() => {
    edge.close()
    telegram.close()
  })

  /** What the backup key signs to be added: proof that the page holds it. */
  const keyPart = async (key: Keys) => signedProof(key, 'backup_key', await deviceChallenge(edge))
  /** The page adds `key` as the backup key with a fresh passkey answer. */
  const addBackup = async (passkey: SoftPasskey, key: Keys) =>
    post(route(), { proof: await passkeyProof(edge, passkey, 'backup_key'), key: await keyPart(key) })

  it('keeps a backup key in memory as in Postgres: one per passkey reservation, never a key that holds a name', async () => {
    const store = new MemoryReservationStore(new MemoryNameStore(), () => clock)
    const subjectOf = (prefix: 'n1' | 'p1', letter: string) => `${prefix}_${letter.repeat(32)}`
    const make = (handle: string, subject: string, card: string, passkeyId: string | null) =>
      store.create({
        handle,
        subject,
        keyKind: passkeyId ? 'passkey' : 'key',
        color: 'lime',
        card,
        referrer: null,
        network: null,
        passkey: passkeyId ? { id: passkeyId, publicKey: new Uint8Array(8), counter: 0 } : null,
      })
    const [mine, other, keyed, backup] = [
      subjectOf('p1', 'a'),
      subjectOf('p1', 'b'),
      subjectOf('n1', 'c'),
      subjectOf('n1', 'd'),
    ]
    assert.equal((await make('memmine', mine, 'Mmine001', 'passkey-a')).status, 'created')
    assert.equal((await make('memother', other, 'Mother01', 'passkey-b')).status, 'created')
    assert.equal((await make('memkeyed', keyed, 'Mkeyed01', null)).status, 'created')

    assert.equal(
      await store.setBackup({ subject: keyed, backup }),
      'no_reservation',
      'a secret-key reservation takes none',
    )
    assert.equal(await store.setBackup({ subject: mine, backup: keyed }), 'key_has_reservation')
    assert.equal(await store.setBackup({ subject: mine, backup }), 'set')
    assert.equal(await store.primaryOf(backup), mine)
    assert.equal((await store.bySubject(mine))?.backupKey, true)
    assert.equal(await store.setBackup({ subject: other, backup }), 'key_has_reservation')
    assert.deepEqual(await make('membackup', backup, 'Mbackup1', null), { status: 'key_has_reservation' })
    assert.equal(await store.setBackup({ subject: mine, backup: null }), 'removed')
    assert.equal(await store.primaryOf(backup), null)
    assert.equal((await store.bySubject(mine))?.backupKey, false)
  })

  it('takes one backup key with a fresh passkey proof only, and replaces or removes it the same way', async () => {
    const passkey = new SoftPasskey()
    assert.equal((await registerPasskey(edge, passkey, 'olena_backup')).status, 201)
    const backup = newKeys()
    assert.equal((await status(await keyProof(edge, backup, 'status'))).status, 404)
    const first = await json(await status(await passkeyProof(edge, passkey, 'status')))
    assert.equal(first.backupKey, false)

    // Neither a session nor a key adds it, nor a passkey answer asked for another action.
    for (const proof of [{ kind: 'session', token: first.session.token }, await keyProof(edge, backup, 'backup_key')]) {
      const refused = await post(route(), { proof, key: await keyPart(backup) })
      assert.equal(refused.status, 400)
      assert.equal((await json(refused)).error, 'invalid_proof')
    }
    assert.equal(
      (await post(route(), { proof: await passkeyProof(edge, passkey, 'status'), key: await keyPart(backup) })).status,
      401,
    )

    // A key that did not sign, or no key at all, spends no passkey answer: the same answer then adds it.
    const proof = await passkeyProof(edge, passkey, 'backup_key')
    const unsigned = { ...(await keyPart(backup)), signature: signWith(newKeys(), 'not this').toString('hex') }
    const forged = await post(route(), { proof, key: unsigned })
    assert.equal(forged.status, 401)
    assert.equal((await json(forged)).error, 'invalid_signature')
    const missing = await post(route(), { proof })
    assert.equal(missing.status, 400)
    assert.equal((await json(missing)).error, 'invalid_key')
    const added = await post(route(), { proof, key: await keyPart(backup) })
    assert.equal(added.status, 200)
    assert.deepEqual(await json(added), { backupKey: true })
    assert.equal(
      (await post(route(), { proof, key: await keyPart(newKeys()) })).status,
      401,
      'a passkey answer works once',
    )

    // The backup key answers for the reservation, as the passkey does.
    const byBackup = await json(await status(await keyProof(edge, backup, 'status')))
    assert.equal(byBackup.handle, 'olena_backup')
    assert.equal(byBackup.keyKind, 'passkey')
    assert.equal(byBackup.backupKey, true)
    assert.match(byBackup.session.expiresAt, ISO)
    assert.equal((await json(await status(await passkeyProof(edge, passkey, 'status')))).backupKey, true)

    // Replaced: the old key holds nothing; a signature of the new key is spent once.
    const next = newKeys()
    const nextPart = await keyPart(next)
    assert.equal(
      (await post(route(), { proof: await passkeyProof(edge, passkey, 'backup_key'), key: nextPart })).status,
      200,
    )
    const replay = await post(route(), { proof: await passkeyProof(edge, passkey, 'backup_key'), key: nextPart })
    assert.equal(replay.status, 409)
    assert.equal((await json(replay)).error, 'nonce_used')
    assert.equal((await status(await keyProof(edge, backup, 'status'))).status, 404)
    assert.equal((await json(await status(await keyProof(edge, next, 'status')))).handle, 'olena_backup')

    // Removed: the backup key holds nothing; the passkey still holds the name.
    const removed = await post(route(), { proof: await passkeyProof(edge, passkey, 'backup_key'), key: null })
    assert.equal(removed.status, 200)
    assert.deepEqual(await json(removed), { backupKey: false })
    assert.equal((await status(await keyProof(edge, next, 'status'))).status, 404)
    const after = await json(await status(await passkeyProof(edge, passkey, 'status')))
    assert.equal(after.handle, 'olena_backup')
    assert.equal(after.backupKey, false)
  })

  it('refuses a backup key that holds a name or backs up another reservation, and a reservation with it', async () => {
    const first = new SoftPasskey()
    const second = new SoftPasskey()
    assert.equal((await registerPasskey(edge, first, 'ihor_first')).status, 201)
    assert.equal((await registerPasskey(edge, second, 'ihor_second')).status, 201)
    const holder = newKeys()
    assert.equal((await reserve(edge, 'ihor_key', holder)).status, 201)

    const holds = await addBackup(first, holder)
    assert.equal(holds.status, 409)
    assert.equal((await json(holds)).error, 'key_has_reservation')
    const backup = newKeys()
    assert.equal((await addBackup(first, backup)).status, 200)
    const twice = await addBackup(second, backup)
    assert.equal(twice.status, 409)
    assert.equal((await json(twice)).error, 'key_has_reservation')
    const reserved = await reserve(edge, 'ihor_backup', backup)
    assert.equal(reserved.status, 409)
    assert.equal((await json(reserved)).error, 'key_has_reservation')
    assert.equal((await json(await nameCheck(edge.base, 'ihor_backup'))).available, true)

    // A reservation made with a secret Name Key takes no backup key: only a passkey adds one.
    const keyed = await post(route(), {
      proof: await keyProof(edge, holder, 'backup_key'),
      key: await keyPart(newKeys()),
    })
    assert.equal(keyed.status, 400)
    assert.equal((await json(keyed)).error, 'invalid_proof')
    assert.equal((await addBackup(new SoftPasskey(), newKeys())).status, 404)
  })

  it('moves the name with the backup key by QR, and then the passkey and the backup key both hold nothing', async () => {
    const passkey = new SoftPasskey()
    assert.equal((await registerPasskey(edge, passkey, 'nadia_move')).status, 201)
    const backup = newKeys()
    assert.equal((await addBackup(passkey, backup)).status, 200)

    const code = await json(
      await post(`${edge.base}/reservations/transfer-code`, { proof: await keyProof(edge, backup, 'transfer_code') }),
    )
    const phone = newKeys()
    const byCode = () => ({ kind: 'code', code: code.code })
    assert.equal((await transfer(edge, phone, byCode)).status, 202)
    const confirmed = await confirmMove(edge, await keyProof(edge, backup, 'transfer_confirm'), code.watch)
    assert.equal(confirmed.status, 200)
    assert.equal((await json(confirmed)).device, deviceTagOf(phone))
    const moved = await transfer(edge, phone, byCode)
    assert.equal(moved.status, 200)
    assert.equal((await json(moved)).handle, 'nadia_move')

    for (const proof of [await passkeyProof(edge, passkey, 'status'), await keyProof(edge, backup, 'status')]) {
      const gone = await status(proof)
      assert.equal(gone.status, 404)
      assert.equal((await json(gone)).error, 'no_reservation')
    }
    const another = newKeys()
    const again = await transfer(edge, another, (nonce) =>
      signedProof(backup, 'transfer', nonce, { device: another.hex }),
    )
    assert.equal(again.status, 404, 'the backup key moves nothing a second time')
    assert.equal((await addBackup(passkey, newKeys())).status, 404)
    assert.equal(
      (await reserve(edge, 'nadia_next', backup)).status,
      201,
      'a backup key whose reservation is gone is free',
    )
  })

  it('moves the name with the backup key itself, bound to the receiving device', async () => {
    const passkey = new SoftPasskey()
    assert.equal((await registerPasskey(edge, passkey, 'oksana_direct')).status, 201)
    const backup = newKeys()
    assert.equal((await addBackup(passkey, backup)).status, 200)
    const phone = newKeys()
    const moved = await transfer(edge, phone, (nonce) => signedProof(backup, 'transfer', nonce, { device: phone.hex }))
    assert.equal(moved.status, 200)
    assert.equal((await json(moved)).handle, 'oksana_direct')
    assert.equal((await status(await passkeyProof(edge, passkey, 'status'))).status, 404)
  })

  it('links Telegram, checks a Seeker and deletes the reservation with the backup key', async () => {
    const passkey = new SoftPasskey()
    assert.equal((await registerPasskey(edge, passkey, 'roman_backup')).status, 201)
    const backup = newKeys()
    assert.equal((await addBackup(passkey, backup)).status, 200)

    const linked = await post(`${edge.base}/telegram/link`, {
      proof: await keyProof(edge, backup, 'telegram'),
      locale: 'en',
    })
    assert.equal(linked.status, 201)
    const start = new URL((await json(linked)).url).searchParams.get('start')
    const chat = 777_321
    const hello = await fetch(`${edge.base}/telegram/webhook`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-telegram-bot-api-secret-token': secret },
      body: JSON.stringify({
        update_id: 1,
        message: {
          message_id: 1,
          date: 0,
          text: `/start ${start}`,
          chat: { id: chat, type: 'private' },
          from: { id: chat, is_bot: false, first_name: 'X', language_code: 'en' },
        },
      }),
    })
    assert.equal((await json(hello)).text, TELEGRAM_TEXT.welcome.en)

    const wallet = newKeys()
    edge.chain.giveGenesisToken(wallet.address)
    const verified = await post(`${edge.base}/seeker/verify`, {
      wallet: await seekerSignIn(edge, wallet, 'roman_backup', forKey(backup)),
      proof: await keyProof(edge, backup, 'seeker'),
    })
    assert.equal(verified.status, 200)
    assert.equal((await json(verified)).seeker, true)

    const byPasskey = await json(await status(await passkeyProof(edge, passkey, 'status')))
    assert.deepEqual(byPasskey.telegram, { connected: true })
    assert.equal(byPasskey.seeker.verified, true)
    assert.equal(byPasskey.wave, 1)
    const unlinked = await post(`${edge.base}/telegram/unlink`, { proof: await keyProof(edge, backup, 'telegram') })
    assert.deepEqual(await json(unlinked), { connected: false })

    // A session from the backup key does not delete; a fresh proof of the backup key does.
    const session = (await json(await status(await keyProof(edge, backup, 'status')))).session.token
    assert.equal(
      (await post(`${edge.base}/reservations/delete`, { proof: { kind: 'session', token: session } })).status,
      400,
    )
    const deleted = await post(`${edge.base}/reservations/delete`, { proof: await keyProof(edge, backup, 'delete') })
    assert.deepEqual(await json(deleted), { deleted: true })
    assert.equal((await status(await passkeyProof(edge, passkey, 'status'))).status, 404)
    assert.equal((await status(await keyProof(edge, backup, 'status'))).status, 404)
    assert.equal((await json(await nameCheck(edge.base, 'roman_backup'))).available, true)
  })
})

describe('Lunko Edge · the Solana limit on the .skr and Seeker routes', () => {
  const LIMIT = 6
  const SOLANA_LIMITED = 'too many Solana reads from this network'
  /** `count` reads of Solana mainnet through /rpc, none kept: each counts in the Solana limit. */
  const rpcReads = (edge: Edge, count: number) =>
    post(
      `${edge.base}/rpc/mainnet`,
      Array.from({ length: count }, (_, id) => ({
        jsonrpc: '2.0',
        id,
        method: 'getAccountInfo',
        params: [newKeys().address],
      })),
    )

  it('counts a hold lookup, a claim owner check and a Seeker check, each before it spends a proof, and a kept answer not at all', async () => {
    const edge = await startEdge({ RATE_LIMIT_PER_MINUTE: String(LIMIT) })
    try {
      const owner = newKeys()
      await edge.chain.registerSkr('bohdan', owner.address)
      assert.equal((await claimInApp(edge, newKeys(), 'bohdan')).status, 409, 'held: the lookup is kept ten minutes')
      clock += 61_000
      const phone = newKeys()
      const signIn = await seekerSignIn(edge, owner, 'bohdan', forDevice(phone))
      assert.notEqual((await rpcReads(edge, LIMIT)).status, 429, 'the minute used up on /rpc')
      const reads = edge.chain.calls()
      const owned = await claimInApp(edge, phone, 'bohdan', signIn)
      assert.deepEqual(
        [owned.status, (await json(owned)).message],
        [429, SOLANA_LIMITED],
        'the kept hold takes nothing, the owner check counts',
      )
      const fresh = await claimInApp(edge, newKeys(), 'bohdana')
      assert.deepEqual([fresh.status, (await json(fresh)).message], [429, SOLANA_LIMITED], 'a new name in the hold')
      const verify = await post(`${edge.base}/seeker/verify`, {})
      assert.deepEqual([verify.status, (await json(verify)).message], [429, SOLANA_LIMITED], 'a Seeker check')
      assert.equal(edge.chain.calls(), reads, 'nothing was read over the limit')
      clock += 61_000
      assert.equal(
        (await claimInApp(edge, phone, 'bohdan', signIn)).status,
        201,
        "the owner's sign-in was not spent: it serves in the next minute",
      )
    } finally {
      edge.close()
    }
  })
})

describe('Lunko Edge · the terms of the privacy notice', () => {
  it('keeps every reservation term as the privacy notice states it', () => {
    const minute = 60_000
    const day = 24 * 60 * minute
    // A reservation lapses 30 days after its wave opened for it; the notice says so in these words.
    assert.equal(RESERVATION_TERM_MS, 30 * day)
    assert.equal(CODE_TTL_MS, 2 * minute, 'a QR or Seeker code, and the window from a scan')
    assert.equal(TELEGRAM_CODE_TTL_MS, 30 * minute, 'a Telegram start link')
    assert.equal(WATCH_KEEP_MS, 10 * minute, 'a code after it expires')
    assert.equal(SPENT_GRACE_MS, 5 * minute, 'a spent proof after it expires')
    assert.equal(SESSION_TTL_MS, 10 * minute, 'a status session')
    assert.equal(CLIENT_HASH_DAYS, 7, 'the keyed hash of a client address')
  })

  it('remembers a spent proof until five minutes past its expiry, by its own clock', async () => {
    let clock = Date.now()
    const store = new MemoryReservationStore(new MemoryNameStore(), () => clock)
    const id = 'a'.repeat(64)
    const expiresAt = clock
    // Checked as unexpired at the very instant it expires, spent, then replayed at the same instant.
    assert.equal(await store.spend(id, expiresAt), true)
    assert.equal(await store.spend(id, expiresAt), false, 'replayed at the instant it expires')
    clock += SPENT_GRACE_MS - 1000
    assert.equal(await store.spend(id, expiresAt), false, 'still spent inside the margin')
    clock += 2000
    assert.equal(await store.spend(id, expiresAt), true, 'forgotten after the margin')
  })
})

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
  it('refuses an IPv4 address only at its safety cap, and makes its proof of work harder from the daily limit', async () => {
    const edge = await startEdge({ RESERVATION_LIMIT_PER_DAY: '2', RESERVATION_CAP_PER_DAY_V4: '5' })
    try {
      const ip = '203.0.113.50'
      const works: number[] = []
      for (const [index, handle] of ['lena_one', 'lena_two', 'lena_three', 'lena_four', 'lena_five'].entries()) {
        works.push(workOf(await powChallenge(edge, ip)))
        assert.equal(
          (await reserveFrom(edge, ip, handle, newKeys())).status,
          201,
          `${index}: a crowd behind one address gets in`,
        )
      }
      assert.deepEqual(works, [1, 1, 2, 2, 4], 'twice the work every RESERVATION_LIMIT_PER_DAY more')
      const sixth = await reserveFrom(edge, ip, 'lena_six', newKeys())
      assert.equal(sixth.status, 429)
      assert.equal((await json(sixth)).error, 'limit_reached')
      assert.ok(edge.logs.includes('reservation limit reached v4'))
      assert.equal((await json(await nameCheck(edge.base, 'lena_six'))).available, true)
      assert.equal(workOf(await powChallenge(edge, '203.0.114.50')), 1, 'another address, the usual work')
      clock += 24 * 60 * 60_000
      assert.equal(workOf(await powChallenge(edge, ip)), 1)
      assert.equal((await reserveFrom(edge, ip, 'lena_six', newKeys())).status, 201, 'a new day, a new count')
    } finally {
      edge.close()
    }
  })

  it('counts an IPv6 /64 as one address, and an IPv4 address mapped into IPv6 as itself', async () => {
    assert.equal(clientNetwork('2001:db8:1:2:3:4:5:6'), '2001:db8:1:2::/64')
    assert.equal(clientNetwork('2001:DB8:1:2::1'), '2001:db8:1:2::/64')
    assert.equal(clientNetwork('2001:db8::1'), '2001:db8:0:0::/64')
    assert.equal(clientNetwork('::1'), '0:0:0:0::/64')
    assert.equal(clientNetwork('fe80::1%eth0'), 'fe80:0:0:0::/64')
    assert.equal(clientNetwork('::ffff:203.0.113.7'), '203.0.113.7')
    assert.equal(clientNetwork('203.0.113.7'), '203.0.113.7')
    const secret = Buffer.alloc(32, 7)
    assert.equal(clientHash(secret, '2001:db8:1:2::a', clock), clientHash(secret, '2001:db8:1:2:ffff::b', clock))
    assert.notEqual(clientHash(secret, '2001:db8:1:2::a', clock), clientHash(secret, '2001:db8:1:3::a', clock))
    assert.notEqual(clientHash(secret, '203.0.113.7', clock), clientHash(secret, '203.0.113.7', clock + 86_400_000))

    const edge = await startEdge({ RESERVATION_LIMIT_PER_DAY: '2', TRUST_PROXY: '1' })
    try {
      const from = async (handle: string, ip: string) => {
        const body = await reservationBody(edge, handle, newKeys())
        return fetch(`${edge.base}/reservations`, {
          body: JSON.stringify(body),
          headers: { 'content-type': 'application/json', 'x-real-ip': ip },
          method: 'POST',
        })
      }
      assert.equal((await from('lena_six_one', '2001:db8:aa:1::1')).status, 201)
      assert.equal((await from('lena_six_two', '2001:db8:aa:1:ffff:ffff:ffff:ffff')).status, 201)
      const third = await from('lena_six_three', '2001:db8:aa:1::9')
      assert.equal(third.status, 429, 'a new address in the same /64 is the same address')
      assert.equal((await json(third)).error, 'limit_reached')
      assert.equal((await from('lena_six_three', '2001:db8:aa:2::1')).status, 201, 'the next /64 is another address')
    } finally {
      edge.close()
    }
  })

  it('never refuses an IPv4 /24, an IPv6 /56 or an IPv6 /48: each makes the proof of work harder, up to ×16', async () => {
    assert.deepEqual(clientNetworks('2001:db8:1:2a3b::1'), [
      { bucket: 'v6_64', network: '2001:db8:1:2a3b::/64' },
      { bucket: 'v6_56', network: '2001:db8:1:2a00::/56' },
      { bucket: 'v6_48', network: '2001:db8:1::/48' },
    ])
    assert.deepEqual(clientNetworks('::ffff:203.0.113.7'), [
      { bucket: 'v4', network: '203.0.113.7' },
      { bucket: 'v4_24', network: '203.0.113.0/24' },
    ])
    assert.deepEqual(clientNetworks('unknown'), [{ bucket: 'other', network: 'unknown' }])
    // Which bucket refuses and which only ramps, with the defaults.
    const defaults = loadConfig({}).reservations.limits
    const rules = (ip: string) =>
      clientBuckets(Buffer.alloc(32, 7), ip, clock, defaults).map(({ bucket, limit, rampFrom, rampStep }) => ({
        bucket,
        limit,
        rampFrom,
        rampStep,
      }))
    assert.deepEqual(rules('203.0.113.7'), [
      { bucket: 'v4', limit: 300, rampFrom: 20, rampStep: 20 },
      { bucket: 'v4_24', limit: NO_LIMIT, rampFrom: 100, rampStep: 100 },
    ])
    assert.deepEqual(rules('2001:db8:1:2a3b::1'), [
      { bucket: 'v6_64', limit: 20, rampFrom: null, rampStep: 1 },
      { bucket: 'v6_56', limit: NO_LIMIT, rampFrom: 40, rampStep: 40 },
      { bucket: 'v6_48', limit: NO_LIMIT, rampFrom: 200, rampStep: 200 },
    ])
    assert.deepEqual(rules('unknown'), [{ bucket: 'other', limit: 20, rampFrom: null, rampStep: 1 }])

    const edge = await startEdge({
      RESERVATION_LIMIT_PER_DAY: '1000',
      RESERVATION_RAMP_V4_24: '2',
      RESERVATION_RAMP_V6_56: '2',
      RESERVATION_RAMP_V6_48: '3',
    })
    try {
      const from = (ip: string, handle: string) => reserveFrom(edge, ip, handle, newKeys())
      const works: number[] = []
      for (let index = 0; index < 10; index += 1) {
        const ip = `198.51.100.${index + 1}`
        works.push(workOf(await powChallenge(edge, ip)))
        assert.equal((await from(ip, `lena_four_${index}`)).status, 201, `${ip}: a full /24 still takes reservations`)
      }
      assert.deepEqual(works, [1, 1, 2, 2, 4, 4, 8, 8, 16, 16], 'twice the work every 2 more, never more than ×16')
      assert.ok(!edge.logs.some((line) => line.startsWith('reservation limit reached')), 'nothing was refused')
      assert.equal(workOf(await powChallenge(edge, '198.51.101.4')), 1, 'the next /24, the usual work')

      assert.equal(workOf(await powChallenge(edge, '2001:db8:bb:100::1')), 1)
      assert.equal((await from('2001:db8:bb:100::1', 'lena_six_a')).status, 201)
      assert.equal((await from('2001:db8:bb:1ff::1', 'lena_six_b')).status, 201, 'the same /56, another /64')
      assert.equal(workOf(await powChallenge(edge, '2001:db8:bb:180::1')), 2, 'a busy /56')
      assert.equal((await from('2001:db8:bb:180::1', 'lena_six_c')).status, 201, 'and still open')
      assert.equal(workOf(await powChallenge(edge, '2001:db8:bb:200::1')), 2, 'another /56 of a busy /48')
      assert.equal(workOf(await powChallenge(edge, '2001:db8:bc::1')), 1, 'the next /48, the usual work')

      // A challenge fetched before the network got busy: one doubling easier still counts, two do not.
      const easy = await solved(await powChallenge(edge, '2001:db8:dd:100::1'))
      const half = await solved(await powChallenge(edge, '2001:db8:dd:100::1'))
      for (const [index, ip] of ['2001:db8:dd:101::1', '2001:db8:dd:102::1'].entries()) {
        assert.equal((await from(ip, `lena_seven_${index}`)).status, 201)
      }
      assert.equal(workOf(await powChallenge(edge, '2001:db8:dd:103::1')), 2)
      const slack = await fetch(`${edge.base}/reservations`, {
        body: JSON.stringify({ ...(await reservationBody(edge, 'lena_seven_2', newKeys())), pow: half }),
        headers: { 'content-type': 'application/json', 'x-real-ip': '2001:db8:dd:103::1' },
        method: 'POST',
      })
      assert.equal(slack.status, 201, 'one doubling of slack: a challenge solved while the network was quiet')
      for (const [index, ip] of ['2001:db8:dd:104::1', '2001:db8:dd:105::1'].entries()) {
        assert.equal((await from(ip, `lena_seven_${index + 3}`)).status, 201)
      }
      assert.equal(workOf(await powChallenge(edge, '2001:db8:dd:106::1')), 4)
      const stale = await fetch(`${edge.base}/reservations`, {
        body: JSON.stringify({ ...(await reservationBody(edge, 'lena_seven_9', newKeys())), pow: easy }),
        headers: { 'content-type': 'application/json', 'x-real-ip': '2001:db8:dd:106::1' },
        method: 'POST',
      })
      assert.equal(stale.status, 403, 'a challenge four times too easy')
      assert.equal((await json(stale)).error, 'bot_check_failed')
      assert.equal((await json(await nameCheck(edge.base, 'lena_seven_9'))).available, true)
      assert.equal(
        (await from('2001:db8:dd:106::1', 'lena_seven_9')).status,
        201,
        'a new challenge at the work it asks',
      )
    } finally {
      edge.close()
    }
  })

  it('makes 5 000 reservations a day from one IPv6 /48 cost some 70 000 usual proofs of work', () => {
    const { limits, pow } = loadConfig({}).reservations
    // Spread over 250 /64s (each refuses at 20) and 256 /56s (each under its ramp): only the /48 ramps.
    assert.equal(limits.address * 250, 5000)
    assert.ok(Math.ceil(5000 / 256) < limits.v6Net56)
    let usual = 0
    for (let count = 0; count < 5000; count += 1) usual += rampFactor(count, limits.v6Net48, limits.v6Net48)
    assert.equal(usual, 200 + 200 * 2 + 200 * 4 + 200 * 8 + 4200 * 16)
    assert.equal(usual, 70_200)
    // And the day's total adds nothing below POW_RAMP_FROM.
    assert.equal(rampFactor(4999, pow.rampFrom, pow.rampStep), 1)
    // 300 from one IPv4 address, the cap.
    let fromOne = 0
    for (let count = 0; count < limits.v4Cap; count += 1) fromOne += rampFactor(count, limits.address, limits.address)
    assert.equal(fromOne, 3820)
  })

  it('counts a refused reservation nowhere, and gives the counts back when a reservation is not made', async () => {
    const store = new MemoryReservationStore(new MemoryNameStore(), () => clock)
    const day = new Date(clock).toISOString().slice(0, 10)
    const max = Number.MAX_SAFE_INTEGER
    const buckets = [
      { hash: 'a'.repeat(64), limit: 2 },
      { hash: 'b'.repeat(64), limit: 3 },
      { hash: 'c'.repeat(64), limit: max },
    ]
    assert.equal(await store.admit(buckets, day), null)
    assert.equal(await store.admit(buckets, day), null)
    assert.equal(await store.admit(buckets, day), 0, 'the address is full')
    assert.equal(await store.counted('b'.repeat(64), day), 2, 'a refused one counts in no bucket')
    const neighbour = [{ hash: 'd'.repeat(64), limit: 2 }, ...buckets.slice(1)]
    assert.equal(await store.admit(neighbour, day), null)
    assert.equal(await store.admit(neighbour, day), 1, 'the network is full')
    assert.equal(await store.counted('d'.repeat(64), day), 1)
    assert.equal(await store.counted('c'.repeat(64), day), 3)
    await store.release(['d'.repeat(64), 'b'.repeat(64), 'c'.repeat(64)], day)
    await store.release(['d'.repeat(64)], day)
    assert.equal(await store.counted('d'.repeat(64), day), 0, 'never below zero')
    assert.equal(await store.counted('b'.repeat(64), day), 2)
    assert.equal(await store.counted('c'.repeat(64), day), 2)

    // Over HTTP: a second name for a key that holds one is refused after the count, and gives it back.
    const edge = await startEdge({ RESERVATION_CAP_PER_DAY_V4: '2' })
    try {
      const key = newKeys()
      assert.equal((await reserveFrom(edge, '203.0.113.9', 'lena_back_a', key)).status, 201)
      const twice = await reserveFrom(edge, '203.0.113.9', 'lena_back_b', key)
      assert.equal(twice.status, 409)
      assert.equal((await json(twice)).error, 'key_has_reservation')
      assert.equal(
        (await reserveFrom(edge, '203.0.113.9', 'lena_back_c', newKeys())).status,
        201,
        'the refused one gave its count back',
      )
      assert.equal((await reserveFrom(edge, '203.0.113.9', 'lena_back_d', newKeys())).status, 429)
    } finally {
      edge.close()
    }
  })

  it('never closes the form for the day: past POW_RAMP_FROM every new proof of work gets harder, up to ×16', async () => {
    const pow = { cost: 5000, counterMax: 600, rampFrom: 5000, rampStep: 5000 }
    const counterAt = (count: number) => powCounterMax(pow, rampFactor(count, pow.rampFrom, pow.rampStep))
    assert.equal(counterAt(0), 600)
    assert.equal(counterAt(4999), 600)
    assert.equal(counterAt(5000), 1200)
    assert.equal(counterAt(9999), 1200)
    assert.equal(counterAt(10_000), 2400)
    assert.equal(counterAt(20_000), 9600)
    assert.equal(counterAt(1e12), 9600, 'never more than ×16')
    assert.equal(rampFactor(1e12, null, 1), 1, 'a bucket without a ramp')

    // The day and the /24 both ramp here: together they still ask ×16 at most.
    const edge = await startEdge({ POW_RAMP_FROM: '2', POW_RAMP_STEP: '1', RESERVATION_RAMP_V4_24: '1' })
    try {
      /** The largest counter among `n` fresh challenges, as the browser finds it. */
      const largest = async (n: number) => {
        let most = 0
        for (let index = 0; index < n; index += 1) {
          const challenge = (await json(await fetch(`${edge.base}/reservations/pow`))) as Challenge
          const solution = await solveChallenge({ challenge, deriveKey })
          most = Math.max(most, solution?.counter ?? Number.POSITIVE_INFINITY)
        }
        return most
      }
      const quiet = await largest(30)
      // altcha-lib draws the counter from 0 to its bound, both included.
      assert.ok(quiet <= 10, `a quiet day: the usual work, POW_COUNTER_MAX 10 (${quiet})`)
      for (let index = 0; index < 6; index += 1) {
        assert.equal(
          (await reserveFrom(edge, `192.0.2.${index + 1}`, `lena_rush_${index}`, newKeys())).status,
          201,
          `${index}`,
        )
      }
      assert.equal(
        workOf(await powChallenge(edge, '192.0.2.200')),
        16,
        'a busy /24 on a busy day: ×16, the ramps never multiply',
      )
      assert.equal(workOf(await powChallenge(edge, '198.51.100.200')), 16, 'from any network')
      const busy = await largest(30)
      assert.ok(busy > 10 && busy <= 160, `a busy day: up to sixteen times the work (${busy})`)
      assert.equal((await reserveFrom(edge, '192.0.2.99', 'lena_rush_late', newKeys())).status, 201, 'and still open')
    } finally {
      edge.close()
    }
  })

  it('counts an invite only from another network than the card that sent it', async () => {
    const edge = await startEdge()
    try {
      const host = newKeys()
      const { card } = await json(await reserveFrom(edge, '203.0.113.20', 'lena_net_host', host))
      const invites = async () =>
        (await json(await post(`${edge.base}/reservations/status`, { proof: await keyProof(edge, host, 'status') })))
          .invites
      const self = newKeys()
      assert.equal((await reserveFrom(edge, '203.0.113.21', 'lena_net_self', self, { referrer: card })).status, 201)
      assert.equal(
        await invites(),
        0,
        'the same /24 is the same network: no invite, the reservation is made all the same',
      )
      await post(`${edge.base}/reservations/delete`, { proof: await keyProof(edge, self, 'delete') })
      assert.equal(await invites(), 0, 'and nothing to take back')
      assert.equal(
        (await reserveFrom(edge, '203.0.114.21', 'lena_net_friend', newKeys(), { referrer: card })).status,
        201,
      )
      assert.equal(await invites(), 1, 'another /24 counts')

      const v6 = newKeys()
      const { card: v6Card } = await json(await reserveFrom(edge, '2001:db8:cc:1::1', 'lena_net_six', v6))
      assert.equal(
        (await reserveFrom(edge, '2001:db8:cc:ff00::1', 'lena_net_six_a', newKeys(), { referrer: v6Card })).status,
        201,
      )
      assert.equal(
        (await reserveFrom(edge, '2001:db8:cd::1', 'lena_net_six_b', newKeys(), { referrer: v6Card })).status,
        201,
      )
      const v6Invites = (
        await json(await post(`${edge.base}/reservations/status`, { proof: await keyProof(edge, v6, 'status') }))
      ).invites
      assert.equal(v6Invites, 1, 'only the other /48 counts')
      const secret = Buffer.alloc(32, 7)
      assert.equal(networkHash(secret, '203.0.113.1'), networkHash(secret, '203.0.113.254'))
      assert.notEqual(networkHash(secret, '203.0.113.1'), networkHash(secret, '203.0.112.1'))
      assert.equal(networkHash(secret, '2001:db8:cc:1::1'), networkHash(secret, '2001:db8:cc:ffff::1'))
      assert.match(networkHash(secret, '203.0.113.1'), /^[0-9a-f]{64}$/, 'a keyed hash, never the address')
    } finally {
      edge.close()
    }
  })

  it('starts the 30-day term when the sweep sees the wave open, then frees the name and takes back the invite', async () => {
    const names = new MemoryNameStore()
    const reservations = new MemoryReservationStore(names, () => clock)
    const closed = await startEdge({ OPEN_WAVE: '2' }, { names, reservations })
    const open = await startEdge({ OPEN_WAVE: '3' }, { names, reservations })
    try {
      const host = newKeys()
      const { card } = await json(await reserve(closed, 'lena_host', host))
      const guest = newKeys()
      assert.equal((await reserveFrom(closed, '198.51.100.40', 'lena_guest', guest, { referrer: card })).status, 201)
      const statusOf = async (edge: Edge, key: Keys) =>
        json(await post(`${edge.base}/reservations/status`, { proof: await keyProof(edge, key, 'status') }))
      assert.equal((await statusOf(closed, host)).invites, 1)

      // Wave 2 is open: the host (one invite) starts its term, the guest (wave 3) does not.
      assert.deepEqual(await closed.sweep(), {
        opened: 1,
        lapsed: 0,
        purged: 0,
        telegram: { sent: 0, gone: 0, unsure: 0, retried: 0, dropped: 0, paused: false, stopped: false },
        feedback: { removed: 0 },
        holds: { ended: 0 },
        reports: { removed: 0 },
      })
      const opened = clock
      assert.equal((await statusOf(closed, host)).moveBy, new Date(opened + RESERVATION_TERM_MS).toISOString())
      assert.equal((await statusOf(closed, guest)).moveBy, null)

      clock += 3 * 86_400_000
      assert.equal((await open.sweep()).opened, 1, 'wave 3 opens three days later')
      assert.equal((await statusOf(open, guest)).moveBy, new Date(clock + RESERVATION_TERM_MS).toISOString())

      // The guest lapses 30 days after its own wave opened; the host 3 days earlier.
      clock = opened + RESERVATION_TERM_MS - 1000
      assert.equal((await open.sweep()).lapsed, 0)
      clock = opened + RESERVATION_TERM_MS + 1000
      assert.equal((await open.sweep()).lapsed, 1)
      assert.equal((await json(await nameCheck(open.base, 'lena_host'))).available, true, 'the name is free again')
      clock += 3 * 86_400_000
      assert.equal((await open.sweep()).lapsed, 1)
      assert.equal((await json(await nameCheck(open.base, 'lena_guest'))).available, true)
      assert.ok(open.logs.some((line) => /^sweep opened=\d+ lapsed=1 /.test(line)))
    } finally {
      closed.close()
      open.close()
    }
  })

  it('takes back an invite when the invited reservation is deleted, never below zero', async () => {
    const edge = await startEdge()
    try {
      const host = newKeys()
      const { card } = await json(await reserve(edge, 'lena_inviter', host))
      const guests = [newKeys(), newKeys()]
      for (const [index, guest] of guests.entries()) {
        await reserveFrom(edge, `198.51.${110 + index}.1`, `lena_invited${index}`, guest, { referrer: card })
      }
      const invites = async () =>
        (await json(await post(`${edge.base}/reservations/status`, { proof: await keyProof(edge, host, 'status') })))
          .invites
      assert.equal(await invites(), 2)
      for (const guest of guests) {
        await post(`${edge.base}/reservations/delete`, { proof: await keyProof(edge, guest, 'delete') })
      }
      assert.equal(await invites(), 0)
    } finally {
      edge.close()
    }
  })

  it('keeps a wave open once it opened for a reservation, even if the invite that opened it goes away', async () => {
    const edge = await startEdge({ OPEN_WAVE: '2' })
    try {
      const statusOf = async (key: Keys) =>
        json(await post(`${edge.base}/reservations/status`, { proof: await keyProof(edge, key, 'status') }))
      const moveCode = async (key: Keys) =>
        post(`${edge.base}/reservations/transfer-code`, { proof: await keyProof(edge, key, 'transfer_code') })
      const invited = async (ip: string, handle: string) => {
        const host = newKeys()
        const { card } = await json(await reserveFrom(edge, ip, handle, host))
        const guest = newKeys()
        assert.equal((await reserveFrom(edge, '198.51.100.60', `${handle}_g`, guest, { referrer: card })).status, 201)
        assert.equal((await statusOf(host)).wave, 2)
        return { host, guest }
      }

      // The sweep saw its wave open; then its invite went away: the wave it got stays open.
      const kept = await invited('203.0.113.60', 'lena_kept')
      await edge.sweep()
      await post(`${edge.base}/reservations/delete`, { proof: await keyProof(edge, kept.guest, 'delete') })
      const after = await statusOf(kept.host)
      assert.equal(after.invites, 0)
      assert.equal(after.wave, 3, 'the wave it would get today')
      assert.equal(after.waveOpen, true, 'the wave it got stays open')
      assert.equal((await moveCode(kept.host)).status, 201, 'and the name can still move to the app')

      // The invite went away before any sweep saw the wave open: it waits for wave 3.
      const late = await invited('203.0.113.61', 'lena_late')
      await post(`${edge.base}/reservations/delete`, { proof: await keyProof(edge, late.guest, 'delete') })
      await edge.sweep()
      assert.equal((await statusOf(late.host)).waveOpen, false)
      const refused = await moveCode(late.host)
      assert.equal(refused.status, 409)
      assert.equal((await json(refused)).error, 'wave_not_open')
    } finally {
      edge.close()
    }
  })

  it('runs the sweep for the scheduler only with its secret', async () => {
    const secret = 'c'.repeat(32)
    const edge = await startEdge({ CRON_SECRET: secret })
    try {
      assert.equal((await fetch(`${edge.base}/cron/sweep`)).status, 401)
      assert.equal(
        (await fetch(`${edge.base}/cron/sweep`, { headers: { authorization: `Bearer ${'d'.repeat(32)}` } })).status,
        401,
      )
      const run = await fetch(`${edge.base}/cron/sweep`, { headers: { authorization: `Bearer ${secret}` } })
      assert.equal(run.status, 200)
      assert.deepEqual(Object.keys(await json(run)).sort(), [
        'feedback',
        'holds',
        'lapsed',
        'opened',
        'purged',
        'reports',
        'telegram',
      ])
      assert.equal((await healthReport(edge.base, secret)).reservations.sweep, 'scheduled')
      assert.ok(!edge.logs.join('\n').includes(secret))
    } finally {
      edge.close()
    }
    const unset = await startEdge()
    try {
      assert.equal((await fetch(`${unset.base}/cron/sweep`, { headers: { authorization: 'Bearer ' } })).status, 401)
    } finally {
      unset.close()
    }
  })

  it('keeps names on the site until their wave opens', async () => {
    const edge = await startEdge({ OPEN_WAVE: '0' })
    try {
      const key = newKeys()
      await reserve(edge, 'ivan_w', key)
      const answer = await json(
        await post(`${edge.base}/reservations/status`, { proof: await keyProof(edge, key, 'status') }),
      )
      assert.equal(answer.waveOpen, false)
      const code = await post(`${edge.base}/reservations/transfer-code`, {
        proof: await keyProof(edge, key, 'transfer_code'),
      })
      assert.equal(code.status, 409)
      assert.equal((await json(code)).error, 'wave_not_open')
      const device = newKeys()
      const direct = await transfer(edge, device, (nonce) =>
        signedProof(key, 'transfer', nonce, { device: device.hex }),
      )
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
      assert.equal((await json(await nameCheck(edge.base, 'khrystia'))).available, true)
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
      const edge = await startEdge(until ? { ...REPORT_ENV, SKR_HOLD_UNTIL: until } : REPORT_ENV)
      try {
        assert.deepEqual((await healthReport(edge.base)).names.skrHold, expected)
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
        const check = await nameCheck(edge.base, handle)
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
        assert.equal((await nameCheck(edge.base, handle)).status, 503, `${mode}: still within the minute`)
        assert.equal(edge.chain.calls(), calls, `${mode}: no lookup within the minute`)

        clock += 61_000
        assert.deepEqual(await json(await nameCheck(edge.base, handle)), { handle, available: true })
        assert.ok(edge.chain.calls() > calls, `${mode}: looked up again after the minute`)
        // The 503 spent none of the visitor's proofs: the same body reserves the name now.
        assert.equal((await post(`${edge.base}/reservations`, body)).status, 201, `${mode}: proofs kept`)
      }

      // A name known to be held, claimed by its owner while mainnet is down: the owner lookup gives
      // the same answer.
      const owner = newKeys()
      await edge.chain.registerSkr('taras_held', owner.address)
      assert.equal((await json(await nameCheck(edge.base, 'taras_held'))).reason, 'held_for_skr')
      const claimer = newKeys()
      const proof = await seekerSignIn(edge, owner, 'taras_held', forDevice(claimer))
      edge.chain.fail('down')
      const claim = await claimInApp(edge, claimer, 'taras_held', proof)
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
      const check = await nameCheck(edge.base, 'taras_hang')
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

describe('Lunko Edge · new @names from one network', () => {
  it('takes 50 new names a day from an address by default, until the app sends a proof of work', () => {
    assert.equal(loadConfig({}).names.claimsPerDay, 50)
    assert.equal(loadConfig({ NAME_CLAIMS_PER_DAY: '20' }).names.claimsPerDay, 20)
  })

  it('counts new names a UTC day per network: without a proof of work an address stops at NAME_CLAIMS_PER_DAY', async () => {
    const service = newKeys()
    const edge = await startEdge({ NAME_CLAIMS_PER_DAY: '2', SERVICE_KEYS: service.hex })
    try {
      const ip = '198.51.100.20'
      const first = newKeys()
      assert.equal((await claimFrom(edge, ip, first, 'vira_one')).status, 201)
      // A claim that makes no new name gives its count back.
      assert.equal((await claimFrom(edge, ip, newKeys(), 'vira_one')).status, 409, 'taken')
      assert.equal((await claimFrom(edge, ip, newKeys(), 'vira_two')).status, 201)
      const third = await claimFrom(edge, ip, newKeys(), 'vira_three')
      assert.equal(third.status, 429)
      assert.equal((await json(third)).error, 'limit_reached')
      assert.equal(third.headers.get('retry-after'), String(secondsToMidnight(clock)))
      assert.equal((await json(await nameCheck(edge.base, 'vira_three'))).available, true, 'nothing was claimed')
      // A key that holds a name gets the same answers as before, and counts nothing.
      assert.equal((await claimFrom(edge, ip, first, 'vira_one')).status, 200)
      const other = await claimFrom(edge, ip, first, 'vira_four')
      assert.equal(other.status, 409)
      assert.equal((await json(other)).error, 'key_has_name')
      // Our own services are not counted.
      assert.equal((await claimFrom(edge, ip, service, 'mia_demo')).status, 201)
      // The next address of the /24 counts on its own (the /24 allows five times as many).
      assert.equal((await claimFrom(edge, '198.51.100.21', newKeys(), 'vira_three')).status, 201)
      // An IPv6 /64 is one address.
      assert.equal((await claimFrom(edge, '2001:db8:20:1::a', newKeys(), 'vira_five')).status, 201)
      assert.equal((await claimFrom(edge, '2001:db8:20:1::b', newKeys(), 'vira_six')).status, 201)
      assert.equal((await claimFrom(edge, '2001:db8:20:1::c', newKeys(), 'vira_seven')).status, 429)
      // A new day, a new count.
      clock += 24 * 60 * 60_000
      assert.equal((await claimFrom(edge, ip, newKeys(), 'vira_seven')).status, 201)
    } finally {
      edge.close()
    }
  })

  it('lets an IPv4 address go on with a proof of work, harder every NAME_CLAIMS_PER_DAY more, up to 15 times as many', async () => {
    const edge = await startEdge({ NAME_CLAIMS_PER_DAY: '1' })
    try {
      const ip = '198.51.100.30'
      const works: number[] = []
      for (const [index, letter] of [...'abcdefghjkmnpqr'].entries()) {
        const challenge = await namePow(edge, ip)
        works.push(workOf(challenge))
        const claimed = await claimFrom(edge, ip, newKeys(), `hanna_${letter}x`, await solved(challenge))
        assert.equal(claimed.status, 201, `claim ${index}`)
      }
      assert.deepEqual(works, [1, 2, 4, 8, ...Array<number>(11).fill(16)], 'twice the work every claim more, up to ×16')
      const capped = await claimFrom(edge, ip, newKeys(), 'hanna_zx', await solved(await namePow(edge, ip)))
      assert.equal(capped.status, 429)
      assert.equal((await json(capped)).error, 'limit_reached')

      // A proof of work counts once. (Other networks from here on: this /24 asks for more work by now.)
      const reused = await solved(await namePow(edge, '203.0.113.31'))
      assert.equal((await claimFrom(edge, '203.0.113.31', newKeys(), 'hanna_once', reused)).status, 201)
      const again = await claimFrom(edge, '203.0.113.31', newKeys(), 'hanna_twice', reused)
      assert.equal(again.status, 403)
      assert.equal((await json(again)).error, 'bot_check_failed')
      // A check made before the network claimed more falls behind: one doubling of slack, no more.
      const early = await namePow(edge, '192.0.2.32')
      for (const handle of ['hanna_early', 'hanna_later']) {
        const fresh = await solved(await namePow(edge, '192.0.2.32'))
        assert.equal((await claimFrom(edge, '192.0.2.32', newKeys(), handle, fresh)).status, 201)
      }
      const stale = await claimFrom(edge, '192.0.2.32', newKeys(), 'hanna_stale', await solved(early))
      assert.equal(stale.status, 403)
      assert.equal((await json(stale)).error, 'bot_check_failed')
      // An IPv6 /64 is refused past its share whatever work it does.
      const home = '2001:db8:30:1::1'
      assert.equal(
        (await claimFrom(edge, home, newKeys(), 'hanna_home', await solved(await namePow(edge, home)))).status,
        201,
      )
      const more = await claimFrom(edge, home, newKeys(), 'hanna_more', await solved(await namePow(edge, home)))
      assert.equal(more.status, 429)
    } finally {
      edge.close()
    }
  })

  it('wants a proof of work for a new name while NAME_POW is required, never for a held name or our services', async () => {
    const service = newKeys()
    const edge = await startEdge({ NAME_POW: 'required', SERVICE_KEYS: service.hex })
    try {
      const ip = '198.51.100.40'
      const device = newKeys()
      const bare = await claimFrom(edge, ip, device, 'marta_one')
      assert.equal(bare.status, 403)
      assert.equal((await json(bare)).error, 'bot_check_failed')
      assert.equal((await claimFrom(edge, ip, device, 'marta_one', await solved(await namePow(edge, ip)))).status, 201)
      assert.equal((await claimFrom(edge, ip, device, 'marta_one')).status, 200, 'the name the key holds')
      assert.equal((await claimFrom(edge, ip, service, 'mia_demo')).status, 201)
    } finally {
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
    ['POST', '/reservations'],
    ['POST', '/reservations/status'],
    ['POST', '/reservations/backup-key'],
    ['POST', '/reservations/transfer-code'],
    ['POST', '/reservations/handoff'],
    ['POST', '/reservations/transfer'],
    ['POST', '/reservations/transfer/confirm'],
    ['GET', '/cards/c4rd'],
    ['POST', '/seeker/verify'],
    ['POST', '/seeker/code'],
    ['POST', '/telegram/link'],
  ] as const
  /** What a person may always do with their data, the app's .skr claim challenge, and the sweep: never switched off. */
  const alwaysRoutes = [
    ['POST', '/reservations/passkey/challenge'],
    ['POST', '/reservations/delete'],
    ['POST', '/seeker/challenge'],
    ['POST', '/telegram/unlink'],
    ['GET', '/cron/sweep'],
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

  it('allows only device .skr challenges when nothing switched reservations on, and says off on /health', async () => {
    for (const nodeEnv of ['', 'development']) {
      const edge = await startEdge({ ...REPORT_ENV, RESERVATIONS: '', OPEN_WAVE: '', NODE_ENV: nodeEnv })
      try {
        assert.ok(await missing(await fetch(`${edge.base}/reservations/pow`)), `NODE_ENV=${nodeEnv}`)
        const refused = await post(`${edge.base}/seeker/challenge`, {
          handle: 'halyna',
          for: forKey(newKeys()),
        })
        assert.equal(refused.status, 400, `NODE_ENV=${nodeEnv}`)
        assert.equal((await json(refused)).error, 'invalid_for')
        const device = await post(`${edge.base}/seeker/challenge`, {
          handle: 'halyna',
          for: forDevice(newKeys()),
        })
        assert.equal(device.status, 200, `NODE_ENV=${nodeEnv}`)
        const health = await healthReport(edge.base)
        assert.deepEqual(
          { switch: health.reservations.switch, openWave: health.reservations.openWave },
          { switch: 'off', openWave: 0 },
        )
        assert.equal(health.production, false)
      } finally {
        edge.close()
      }
    }
    const on = await startEdge({ ...REPORT_ENV, RESERVATIONS: 'on', OPEN_WAVE: '1' })
    try {
      const health = await healthReport(on.base)
      assert.deepEqual(
        { switch: health.reservations.switch, openWave: health.reservations.openWave },
        { switch: 'on', openWave: 1 },
      )
      const byKey = await post(`${on.base}/seeker/challenge`, {
        handle: 'halyna',
        for: forKey(newKeys()),
      })
      assert.equal(byKey.status, 200)
    } finally {
      on.close()
    }
  })

  it('answers 404 on every reservation, Seeker, card and Telegram link route while off; names, market and swap still answer', async () => {
    const edge = await startEdge({ RESERVATIONS: 'off' })
    try {
      for (const [method, path] of reservationRoutes) {
        const response = method === 'POST' ? await post(`${edge.base}${path}`, {}) : await fetch(`${edge.base}${path}`)
        assert.ok(await missing(response), `${method} ${path}`)
      }
      for (const [method, path] of alwaysRoutes) {
        const response = method === 'POST' ? await post(`${edge.base}${path}`, {}) : await fetch(`${edge.base}${path}`)
        assert.equal(await missing(response), false, `${method} ${path} stays`)
      }
      const preflight = await fetch(`${edge.base}/reservations`, {
        method: 'OPTIONS',
        headers: { origin: 'https://lunko.app', 'access-control-request-method': 'POST' },
      })
      assert.ok(await missing(preflight), 'the site is not even let to ask')
      assert.equal((await json(await nameCheck(edge.base, 'anna_k'))).available, true)
      assert.equal((await post(`${edge.base}/names`, {})).status, 400, 'claiming a name in the app still answers')
      assert.equal((await fetch(`${edge.base}/health`)).status, 200)
      for (const path of ['/market/global', '/swap/equities']) {
        assert.equal(await missing(await fetch(`${edge.base}${path}`)), false, path)
      }
    } finally {
      edge.close()
    }
  })

  it('keeps holding a name equal to a .skr name while off, and lets its .skr owner claim it in the app', async () => {
    const edge = await startEdge({ RESERVATIONS: 'off' })
    try {
      const owner = newKeys()
      await edge.chain.registerSkr('halyna', owner.address)
      assert.deepEqual(await json(await nameCheck(edge.base, 'halyna')), {
        handle: 'halyna',
        available: false,
        reason: 'held_for_skr',
      })
      const claim = await claimInApp(edge, newKeys(), 'halyna')
      assert.equal(claim.status, 409)
      assert.equal((await json(claim)).error, 'held_for_skr')
      // Reservation targets stay closed while off; only a device key in the app can ask for a .skr challenge.
      for (const target of [
        forKey(newKeys()),
        { kind: 'passkey', id: 'cred_abcd1234' },
        { kind: 'session', token: 'tok' },
        { kind: 'code', code: 'ABCDEFGHJKLMNPQRSTUVWXYZ' },
      ]) {
        const refused = await post(`${edge.base}/seeker/challenge`, { handle: 'halyna', for: target })
        assert.equal(refused.status, 400)
        assert.equal((await json(refused)).error, 'invalid_for')
      }
      const strangerPhone = newKeys()
      const notOwner = await claimInApp(
        edge,
        strangerPhone,
        'halyna',
        await seekerSignIn(edge, newKeys(), 'halyna', forDevice(strangerPhone)),
      )
      assert.equal(notOwner.status, 403)
      assert.equal((await json(notOwner)).error, 'skr_not_owner')
      const ownerPhone = newKeys()
      const claimed = await claimInApp(
        edge,
        ownerPhone,
        'halyna',
        await seekerSignIn(edge, owner, 'halyna', forDevice(ownerPhone)),
      )
      assert.equal(claimed.status, 201)
      assert.deepEqual(await json(claimed), { handle: 'halyna', status: 'claimed' })
      assert.equal(
        (await claimInApp(edge, newKeys(), 'halyna_m')).status,
        201,
        'a name with no .skr is claimed as usual',
      )
    } finally {
      edge.close()
    }
  })

  it('lets a person delete a reservation and turn Telegram off while reservations are off, and keeps the sweep', async () => {
    const names = new MemoryNameStore()
    const reservations = new MemoryReservationStore(names, () => clock)
    const secret = 'c'.repeat(32)
    const on = await startEdge({ CRON_SECRET: secret, OPEN_WAVE: '3' }, { names, reservations })
    const off = await startEdge({ RESERVATIONS: 'off', CRON_SECRET: secret, OPEN_WAVE: '3' }, { names, reservations })
    try {
      const key = newKeys()
      await reserve(on, 'halyna_off', key)
      const passkey = new SoftPasskey()
      assert.equal((await registerPasskey(on, passkey, 'halyna_pk')).status, 201)

      // A passkey challenge answers only for deleting and for Telegram while off.
      for (const action of ['status', 'transfer_code', 'seeker_code', 'backup_key']) {
        const refused = await post(`${off.base}/reservations/passkey/challenge`, { action })
        assert.equal(refused.status, 400, action)
        assert.equal((await json(refused)).error, 'invalid_action')
      }
      assert.deepEqual(
        await json(await post(`${off.base}/telegram/unlink`, { proof: await passkeyProof(off, passkey, 'telegram') })),
        { connected: false },
      )
      assert.equal(
        (await post(`${off.base}/reservations/delete`, { proof: await passkeyProof(off, passkey, 'delete') })).status,
        200,
      )
      assert.equal((await json(await nameCheck(off.base, 'halyna_pk'))).available, true)
      assert.equal(
        (await post(`${off.base}/reservations/delete`, { proof: await keyProof(off, key, 'delete') })).status,
        200,
      )
      assert.equal((await json(await nameCheck(off.base, 'halyna_off'))).available, true)

      const sweep = await fetch(`${off.base}/cron/sweep`, { headers: { authorization: `Bearer ${secret}` } })
      assert.equal(sweep.status, 200, 'the sweep keeps the retention terms while off')
      assert.equal((await fetch(`${off.base}/cron/sweep`)).status, 401)
    } finally {
      on.close()
      off.close()
    }
  })

  it('serves the same routes when switched on', async () => {
    const edge = await startEdge({ RESERVATIONS: 'on' })
    try {
      for (const [method, path] of [...reservationRoutes, ...alwaysRoutes]) {
        const response = method === 'POST' ? await post(`${edge.base}${path}`, {}) : await fetch(`${edge.base}${path}`)
        assert.equal(await missing(response), false, `${method} ${path}`)
      }
    } finally {
      edge.close()
    }
  })
})

describe('Lunko Edge · the Telegram bot of one message', () => {
  const token = `7000000001:${'T'.repeat(35)}`
  const secret = `s3cr3t_${'w'.repeat(33)}`
  let telegram: FakeTelegram
  const bot = () => ({ TELEGRAM_BOT_TOKEN: token, TELEGRAM_WEBHOOK_SECRET: secret, TELEGRAM_API_URL: telegram.url })
  const sent = () => telegram.calls.filter((call) => call.method === 'sendMessage')

  before(async () => {
    telegram = await startFakeTelegram()
  })
  after(() => telegram.close())

  /** An update from Telegram, as the webhook receives it. */
  const update = (edge: Edge, text: string, chatId = 777_001, extra: Record<string, unknown> = {}, header = secret) =>
    fetch(`${edge.base}/telegram/webhook`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-telegram-bot-api-secret-token': header },
      body: JSON.stringify({
        update_id: 1,
        message: {
          message_id: 1,
          date: 0,
          text,
          chat: { id: chatId, type: 'private' },
          from: { id: chatId, is_bot: false, first_name: 'X', language_code: 'en' },
          ...extra,
        },
      }),
    })

  async function link(edge: Edge, key: Keys, locale = 'uk') {
    const response = await post(`${edge.base}/telegram/link`, { proof: await keyProof(edge, key, 'telegram'), locale })
    assert.equal(response.status, 201)
    return json(response)
  }
  const startCode = (url: string) => new URL(url).searchParams.get('start') ?? ''
  const connected = async (edge: Edge, key: Keys) =>
    (await json(await post(`${edge.base}/reservations/status`, { proof: await keyProof(edge, key, 'status') })))
      .telegram.connected

  it('starts without a token: the button answers "not yet", spends no proof, and there is no webhook', async () => {
    const edge = await startEdge(REPORT_ENV)
    try {
      const key = newKeys()
      await reserve(edge, 'tetiana_b', key)
      const proof = await keyProof(edge, key, 'telegram')
      const notYet = await post(`${edge.base}/telegram/link`, { proof, locale: 'uk' })
      assert.equal(notYet.status, 503)
      assert.equal((await json(notYet)).error, 'telegram_not_ready')
      const unlink = await post(`${edge.base}/telegram/unlink`, { proof })
      assert.deepEqual(await json(unlink), { connected: false }, 'the same proof was not spent by the 503')
      const webhook = await update(edge, '/start')
      assert.equal(webhook.status, 404)
      assert.equal((await json(webhook)).message, 'no such route')
      assert.equal((await healthReport(edge.base)).reservations.telegram, 'not_ready')
    } finally {
      edge.close()
    }
  })

  it('reads the bot settings and never echoes a token', () => {
    assert.equal(loadConfig({}).telegram.token, null)
    assert.equal(loadConfig({}).telegram.username, 'LunkoApp_bot')
    assert.throws(
      () => loadConfig({ TELEGRAM_BOT_TOKEN: token }),
      /TELEGRAM_WEBHOOK_SECRET is required with TELEGRAM_BOT_TOKEN/,
    )
    assert.throws(
      () => loadConfig({ TELEGRAM_WEBHOOK_SECRET: secret }),
      /TELEGRAM_BOT_TOKEN is required with TELEGRAM_WEBHOOK_SECRET/,
    )
    for (const [name, value] of [
      ['TELEGRAM_BOT_TOKEN', 'not-a-token-value'],
      ['TELEGRAM_WEBHOOK_SECRET', 'short'],
      ['CRON_SECRET', 'short'],
    ] as const) {
      assert.throws(
        () => loadConfig({ ...bot(), [name]: value }),
        (error: Error) => error.message.startsWith(name) && !error.message.includes(value),
        name,
      )
    }
    assert.throws(() => loadConfig({ ...bot(), TELEGRAM_API_URL: 'http://api.telegram.example' }), /must use https/)
    assert.throws(() => loadConfig({ TELEGRAM_BOT_USERNAME: 'lunko' }), /TELEGRAM_BOT_USERNAME/)
  })

  it('links with a one-time code, says hello once, and sends exactly one message when the wave opens', async () => {
    const names = new MemoryNameStore()
    const reservations = new MemoryReservationStore(names, () => clock)
    const before = await startEdge({ ...bot(), OPEN_WAVE: '2' }, { names, reservations })
    const opened = await startEdge({ ...bot(), OPEN_WAVE: '3' }, { names, reservations })
    try {
      const key = newKeys()
      await reserve(before, 'tetiana_k', key)
      const linked = await link(before, key)
      assert.match(linked.url, /^https:\/\/t\.me\/LunkoApp_bot\?start=[A-Za-z0-9_-]{22}$/)
      assert.ok(!linked.url.includes('tetiana') && !linked.url.includes(key.hex), 'no name and no key in the link')
      assert.equal(Date.parse(linked.expiresAt) - clock, 30 * 60_000)
      assert.match(linked.watch, /^[A-Za-z0-9_-]{16}$/)
      assert.equal(await connected(before, key), false)

      assert.equal((await update(before, `/start ${startCode(linked.url)}`, 777_001, {}, 'wrong')).status, 401)
      const hello = await update(before, `/start ${startCode(linked.url)}`)
      assert.equal(hello.status, 200)
      assert.deepEqual(await json(hello), { method: 'sendMessage', chat_id: 777_001, text: TELEGRAM_TEXT.welcome.uk })
      assert.match(TELEGRAM_TEXT.welcome.uk, /Це розмова з сервером LUNKO\./)
      assert.equal(await connected(before, key), true)
      assert.equal(
        (await json(await post(`${before.base}/reservations/handoff`, { watch: linked.watch }))).state,
        'used',
      )
      const twice = await json(await update(before, `/start ${startCode(linked.url)}`))
      assert.equal(twice.text, TELEGRAM_TEXT.stale.uk, 'a start code works once')

      // Wave 3 is not open yet: no message. Then it opens: one message, and the chat is forgotten.
      await before.sweep()
      assert.equal(sent().length, 0)
      const report = await opened.sweep()
      assert.equal(report.telegram.sent, 1)
      assert.equal(sent().length, 1)
      const [message] = sent()
      assert.equal(message?.token, token)
      assert.deepEqual(message?.body, {
        chat_id: 777_001,
        text: TELEGRAM_TEXT.wave.uk,
        link_preview_options: { is_disabled: true },
      })
      assert.ok(!String(message?.body.text).includes('tetiana'), 'no name in the message')
      assert.match(String(message?.body.text), /Ми ніколи не просимо сід-фразу, пароль чи гроші\./)
      await opened.sweep()
      assert.equal(sent().length, 1, 'one message, never two')
      assert.equal(await connected(opened, key), false, 'the chat is forgotten after the message')

      const logs = [...before.logs, ...opened.logs].join('\n')
      for (const secretWord of ['777001', startCode(linked.url), 'tetiana', token, secret]) {
        assert.ok(!logs.includes(secretWord), 'logs hold no chat, code, name or secret')
      }
      assert.ok(opened.logs.some((line) => line.startsWith('sweep opened=') && line.includes('telegram sent=1')))
    } finally {
      before.close()
      opened.close()
    }
  })

  it('answers /stop, a bare /start, other words and other chats; forgets the chat on /stop or unlink', async () => {
    const edge = await startEdge({ ...bot(), OPEN_WAVE: '2' })
    try {
      const key = newKeys()
      await reserve(edge, 'tetiana_s', key)
      await update(edge, `/start ${startCode((await link(edge, key, 'en')).url)}`, 777_002)
      assert.equal(await connected(edge, key), true)
      assert.equal((await json(await update(edge, '/start', 777_002))).text, TELEGRAM_TEXT.noCode.en)
      assert.equal((await json(await update(edge, 'hello?', 777_002))).text, TELEGRAM_TEXT.help.en)
      assert.equal(
        (await json(await update(edge, 'привіт', 777_002, { from: { id: 1, language_code: 'uk-UA' } }))).text,
        TELEGRAM_TEXT.help.uk,
      )
      assert.deepEqual(
        await json(await update(edge, '/stop', 9, { chat: { id: -100, type: 'group' } })),
        {},
        'groups are ignored',
      )
      const stopped = await json(await update(edge, '/stop@LunkoApp_bot', 777_002))
      assert.equal(stopped.text, TELEGRAM_TEXT.stopped.en)
      assert.equal(await connected(edge, key), false)

      await update(edge, `/start ${startCode((await link(edge, key)).url)}`, 777_003)
      assert.equal(await connected(edge, key), true)
      const unlinked = await post(`${edge.base}/telegram/unlink`, { proof: await keyProof(edge, key, 'telegram') })
      assert.deepEqual(await json(unlinked), { connected: false })
      assert.equal(await connected(edge, key), false)

      // Deleting the reservation forgets its chat too.
      await update(edge, `/start ${startCode((await link(edge, key)).url)}`, 777_004)
      await post(`${edge.base}/reservations/delete`, { proof: await keyProof(edge, key, 'delete') })
      assert.equal(sent().length, 1, 'no message to a deleted reservation')
    } finally {
      edge.close()
    }
  })

  it('forgets a blocked chat, waits when Telegram asks to slow down, and gives up after five failures', async () => {
    const names = new MemoryNameStore()
    const reservations = new MemoryReservationStore(names, () => clock)
    const edge = await startEdge({ ...bot(), OPEN_WAVE: '3' }, { names, reservations })
    try {
      const people = [newKeys(), newKeys(), newKeys()]
      for (const [index, key] of people.entries()) {
        await reserve(edge, `tetiana_q${index}`, key)
        await update(edge, `/start ${startCode((await link(edge, key)).url)}`, 778_000 + index)
      }
      const before = sent().length
      telegram.answerNext('blocked', 'slow_down')
      const first = await edge.sweep()
      assert.deepEqual(first.telegram, {
        sent: 0,
        gone: 1,
        unsure: 0,
        retried: 0,
        dropped: 0,
        paused: true,
        stopped: false,
      })
      assert.equal(await connected(edge, people[0] as Keys), false, 'a blocked bot forgets the chat')
      assert.equal(await connected(edge, people[1] as Keys), true, 'slowed down: kept for the next run')
      const second = await edge.sweep()
      assert.equal(second.telegram.sent, 2)
      assert.equal(sent().length - before, 4)

      const stubborn = newKeys()
      await reserve(edge, 'tetiana_down', stubborn)
      await update(edge, `/start ${startCode((await link(edge, stubborn)).url)}`, 779_000)
      for (let run = 1; run <= 5; run += 1) {
        telegram.answerNext('refused')
        const report = await edge.sweep()
        assert.equal(report.telegram.retried, 1, `run ${run}`)
        assert.equal(report.telegram.stopped, true, `run ${run}`)
        assert.equal(await connected(edge, stubborn), run < 5, `run ${run}`)
      }
    } finally {
      edge.close()
    }
  })

  it('never sends twice: a send that may have gone out (a server error, a lost connection) forgets the chat', async () => {
    const names = new MemoryNameStore()
    const reservations = new MemoryReservationStore(names, () => clock)
    const edge = await startEdge({ ...bot(), OPEN_WAVE: '3' }, { names, reservations })
    try {
      const people = [newKeys(), newKeys()]
      for (const [index, key] of people.entries()) {
        await reserve(edge, `tetiana_u${index}`, key)
        await update(edge, `/start ${startCode((await link(edge, key)).url)}`, 780_000 + index)
      }
      const before = sent().length
      const waiting = async () => (await Promise.all(people.map((key) => connected(edge, key)))).filter(Boolean).length
      telegram.answerNext('down', 'reset')
      const report = await edge.sweep()
      const once = { sent: 0, gone: 0, unsure: 1, retried: 0, dropped: 0, paused: false, stopped: true }
      assert.deepEqual(report.telegram, once)
      assert.equal(await waiting(), 1, 'the first is forgotten unsent again; Telegram may be down, so the run stopped')
      assert.deepEqual((await edge.sweep()).telegram, once, 'the next run: the lost connection')
      assert.equal(await waiting(), 0)
      assert.equal((await edge.sweep()).telegram.unsure, 0)
      assert.equal(sent().length - before, 2, 'no second try')
    } finally {
      edge.close()
    }
  })

  it('tells a send that surely failed from one that may have gone out', async () => {
    const config = loadConfig(bot()).telegram
    telegram.answerNext('refused', 'down', 'reset', 'hang', 'unauthorized', 'no_bot')
    assert.deepEqual(await sendTelegramMessage(config, 1, 'x'), { status: 'retry', retryAfterSeconds: null })
    assert.deepEqual(await sendTelegramMessage(config, 1, 'x'), { status: 'unsure' }, 'a 502')
    assert.deepEqual(await sendTelegramMessage(config, 1, 'x'), { status: 'unsure' }, 'the connection dropped')
    assert.deepEqual(await sendTelegramMessage(config, 1, 'x'), { status: 'unsure' }, 'no answer in time')
    assert.deepEqual(await sendTelegramMessage(config, 1, 'x'), { status: 'paused' }, 'a 401: a wrong or revoked token')
    assert.deepEqual(await sendTelegramMessage(config, 1, 'x'), { status: 'paused' }, 'a 404: no such bot')
    const calls = telegram.calls.length
    assert.deepEqual(await sendTelegramMessage({ ...config, token: '' }, 1, 'x'), { status: 'paused' }, 'no token')
    assert.equal(telegram.calls.length, calls, 'and nothing was sent')
    // Nothing listens at the address: the request never left, so it may be tried again.
    const closed = createServer()
    await new Promise<void>((resolve) => closed.listen(0, '127.0.0.1', resolve))
    const port = (closed.address() as AddressInfo).port
    await new Promise<void>((resolve) => closed.close(() => resolve()))
    const nowhere = { ...config, apiBase: `http://127.0.0.1:${port}` }
    assert.deepEqual(await sendTelegramMessage(nowhere, 1, 'x'), { status: 'retry', retryAfterSeconds: null })
  })

  it('checks the time before every send and leaves the rest of the batch for the next run', async () => {
    const names = new MemoryNameStore()
    const reservations = new MemoryReservationStore(names, () => clock)
    const edge = await startEdge({ ...bot(), OPEN_WAVE: '3' }, { names, reservations })
    try {
      const people = Array.from({ length: 10 }, () => newKeys())
      for (const [index, key] of people.entries()) {
        await reserve(edge, `tetiana_t${index}`, key)
        await update(edge, `/start ${startCode((await link(edge, key)).url)}`, 781_000 + index)
      }
      // Each send takes three seconds: the budget allows seven.
      const step = 3_000
      telegram.onSend = () => {
        clock += step
      }
      const first = await edge.sweep()
      assert.equal(first.telegram.sent, Math.ceil(TELEGRAM_BUDGET_MS / step))
      const waiting = (await Promise.all(people.map((key) => connected(edge, key)))).filter(Boolean).length
      assert.equal(waiting, 10 - first.telegram.sent, 'the rest wait unclaimed')
      const second = await edge.sweep()
      assert.equal(second.telegram.sent, 10 - first.telegram.sent)
      assert.equal(second.telegram.dropped, 0, 'none of them was left claimed')
    } finally {
      telegram.onSend = undefined
      edge.close()
    }
  })

  it('counts the 20 s from the start of the run: the database part of the run spends them too', async () => {
    const names = new MemoryNameStore()
    const reservations = new MemoryReservationStore(names, () => clock)
    const edge = await startEdge({ ...bot(), OPEN_WAVE: '3' }, { names, reservations })
    try {
      const people = Array.from({ length: 6 }, () => newKeys())
      for (const [index, key] of people.entries()) {
        await reserve(edge, `tetiana_s${index}`, key)
        await update(edge, `/start ${startCode((await link(edge, key)).url)}`, 785_000 + index)
      }
      // The waves and the lapses take 11 s, each send three: two seconds of the budget are left
      // after three sends.
      const sweepStore = reservations.sweep.bind(reservations)
      reservations.sweep = async (input) => {
        clock += 11_000
        return sweepStore(input)
      }
      telegram.onSend = () => {
        clock += 3_000
      }
      const first = await edge.sweep()
      assert.equal(first.telegram.sent, Math.ceil((TELEGRAM_BUDGET_MS - 11_000) / 3_000))
      assert.equal(first.telegram.sent, 3)
      const second = await edge.sweep()
      assert.equal(second.telegram.sent, 3)
    } finally {
      telegram.onSend = undefined
      edge.close()
    }
  })

  it('stops sending at the first failure, and the rest wait for the next run without paying a try', async () => {
    const names = new MemoryNameStore()
    const reservations = new MemoryReservationStore(names, () => clock)
    const edge = await startEdge({ ...bot(), OPEN_WAVE: '3' }, { names, reservations })
    try {
      const people = [newKeys(), newKeys(), newKeys()]
      for (const [index, key] of people.entries()) {
        await reserve(edge, `tetiana_o${index}`, key)
        await update(edge, `/start ${startCode((await link(edge, key)).url)}`, 786_000 + index)
      }
      const waiting = async () => (await Promise.all(people.map((key) => connected(edge, key)))).filter(Boolean).length
      const before = sent().length
      // Telegram fails five runs in a row: one send a run, one try paid a run, by the same chat.
      for (let run = 1; run <= 5; run += 1) {
        telegram.answerNext('refused')
        const report = await edge.sweep()
        assert.deepEqual(
          report.telegram,
          { sent: 0, gone: 0, unsure: 0, retried: 1, dropped: run === 5 ? 1 : 0, paused: false, stopped: true },
          `run ${run}`,
        )
      }
      assert.equal(sent().length - before, 5, 'one send a run, never the whole queue')
      assert.equal(await waiting(), 2, 'five failures dropped one chat; the two others paid nothing')
      const back = await edge.sweep()
      assert.deepEqual(back.telegram, {
        sent: 2,
        gone: 0,
        unsure: 0,
        retried: 0,
        dropped: 0,
        paused: false,
        stopped: false,
      })
    } finally {
      edge.close()
    }
  })

  it('pauses when Telegram refuses the bot itself (401, 404): nobody pays a try', async () => {
    const names = new MemoryNameStore()
    const reservations = new MemoryReservationStore(names, () => clock)
    const edge = await startEdge({ ...bot(), OPEN_WAVE: '3' }, { names, reservations })
    try {
      const people = [newKeys(), newKeys()]
      for (const [index, key] of people.entries()) {
        await reserve(edge, `tetiana_p${index}`, key)
        await update(edge, `/start ${startCode((await link(edge, key)).url)}`, 787_000 + index)
      }
      const waiting = async () => (await Promise.all(people.map((key) => connected(edge, key)))).filter(Boolean).length
      for (let run = 1; run <= 6; run += 1) {
        telegram.answerNext(run % 2 === 1 ? 'unauthorized' : 'no_bot')
        const report = await edge.sweep()
        assert.deepEqual(
          report.telegram,
          { sent: 0, gone: 0, unsure: 0, retried: 0, dropped: 0, paused: true, stopped: false },
          `run ${run}`,
        )
      }
      assert.equal(await waiting(), 2, 'six refused runs, and both still wait')
      assert.ok(edge.logs.some((line) => line.startsWith('sweep ') && line.endsWith(' paused')))
      assert.equal((await edge.sweep()).telegram.sent, 2)
    } finally {
      edge.close()
    }
  })

  it('sends the one message to a reservation whose wave opened, even if its invite went away since', async () => {
    const names = new MemoryNameStore()
    const reservations = new MemoryReservationStore(names, () => clock)
    const edge = await startEdge({ ...bot(), OPEN_WAVE: '2' }, { names, reservations })
    try {
      const host = newKeys()
      const { card } = await json(await reserveFrom(edge, '203.0.113.70', 'tetiana_kept', host))
      const guest = newKeys()
      assert.equal((await reserveFrom(edge, '198.51.100.70', 'tetiana_kept_g', guest, { referrer: card })).status, 201)
      await edge.sweep()
      await post(`${edge.base}/reservations/delete`, { proof: await keyProof(edge, guest, 'delete') })
      await update(edge, `/start ${startCode((await link(edge, host)).url)}`, 788_001)
      const before = sent().length
      assert.equal((await edge.sweep()).telegram.sent, 1, 'wave 3 is not open, but the host got wave 2')
      assert.equal(sent().length - before, 1)
      assert.equal(await connected(edge, host), false)
    } finally {
      edge.close()
    }
  })

  it('keeps a send in flight when the chat is linked again: no second send, and the tries it paid stay', async () => {
    const names = new MemoryNameStore()
    const reservations = new MemoryReservationStore(names, () => clock)
    const edge = await startEdge({ ...bot(), OPEN_WAVE: '3' }, { names, reservations })
    try {
      const relink = async (key: Keys, chat: number) => {
        const answer = await json(await update(edge, `/start ${startCode((await link(edge, key)).url)}`, chat))
        assert.equal(answer.text, TELEGRAM_TEXT.welcome.uk)
      }
      const due = async () => (await reservations.telegramDue({ openWave: 3, limit: 10, staleMs: 600_000 })).due
      const key = newKeys()
      await reserve(edge, 'tetiana_held', key)
      const subject = nameKeySubject(Buffer.from(key.hex, 'hex'))
      await relink(key, 789_001)
      assert.equal((await due()).length, 1, 'a run claims it and is sending')
      await relink(key, 789_002)
      assert.deepEqual(await due(), [], 'still claimed: no second run sends it')
      // That send surely failed: one try. Claimed again, linked again: the try stays with it.
      assert.equal(await reservations.telegramRetry(subject, 2), 'kept')
      assert.equal((await due()).length, 1)
      await relink(key, 789_003)
      assert.equal(await reservations.telegramRetry(subject, 2), 'dropped', 'its second failure is its last')

      // Not in flight: a new link starts afresh.
      const other = newKeys()
      await reserve(edge, 'tetiana_fresh', other)
      const otherSubject = nameKeySubject(Buffer.from(other.hex, 'hex'))
      await relink(other, 789_004)
      assert.equal(await reservations.telegramRetry(otherSubject, 2), 'kept')
      await relink(other, 789_005)
      assert.equal(
        await reservations.telegramRetry(otherSubject, 2),
        'kept',
        'the try before the new link is forgotten',
      )
    } finally {
      edge.close()
    }
  })

  it('connects nothing on /start while reservations are off, and still forgets a chat on /stop', async () => {
    const names = new MemoryNameStore()
    const reservations = new MemoryReservationStore(names, () => clock)
    const on = await startEdge({ ...bot(), OPEN_WAVE: '0' }, { names, reservations })
    const off = await startEdge({ ...bot(), RESERVATIONS: 'off', OPEN_WAVE: '0' }, { names, reservations })
    try {
      const key = newKeys()
      await reserve(on, 'tetiana_off', key)
      const started = await update(off, `/start ${startCode((await link(on, key)).url)}`, 782_000)
      assert.equal((await json(started)).text, TELEGRAM_TEXT.stale.en)
      assert.equal(await connected(on, key), false)
      await update(on, `/start ${startCode((await link(on, key)).url)}`, 782_000)
      assert.equal(await connected(on, key), true)
      assert.equal((await json(await update(off, '/stop', 782_000))).text, TELEGRAM_TEXT.stopped.en)
      assert.equal(await connected(on, key), false)
    } finally {
      on.close()
      off.close()
    }
  })

  it('sets the webhook with its secret, keeps the published profile and checks it names our server', async () => {
    const config = loadConfig(bot()).telegram
    const webhook = 'https://edge.lunko.example/telegram/webhook'
    const before = telegram.calls.length
    const result = await setupTelegramBot(config, webhook)
    assert.equal(result.usernameMatches, true)
    assert.ok(result.steps.every((step) => step.ok))
    const calls = telegram.calls.slice(before)
    // The descriptions the operator published stay as they are: read and checked, never written.
    assert.deepEqual(
      calls.map((call) => call.method),
      ['setWebhook', 'setMyCommands', 'setMyCommands', 'getMyDescription', 'getMyShortDescription', 'getMe'],
    )
    assert.deepEqual(
      result.steps.filter((step) => step.note).map((step) => [step.method, step.note]),
      [
        ['getMyDescription', 'names our server'],
        ['getMyShortDescription', 'names our server'],
      ],
    )
    assert.deepEqual(calls[0]?.body, {
      url: 'https://edge.lunko.example/telegram/webhook',
      secret_token: secret,
      allowed_updates: ['message'],
      drop_pending_updates: true,
      max_connections: 10,
    })

    // A published description without the server line is reported, not changed.
    telegram.profile.description = 'One message when your LUNKO wave opens.'
    const missing = await setupTelegramBot(config, webhook)
    assert.deepEqual(
      missing.steps.find((step) => step.method === 'getMyDescription'),
      {
        method: 'getMyDescription',
        ok: false,
        note: 'does not name our server',
      },
    )
    assert.equal(telegram.profile.description, 'One message when your LUNKO wave opens.')

    // --profile writes ours, in English and Ukrainian, and then the check passes again.
    const set = telegram.calls.length
    const written = await setupTelegramBot(config, webhook, { profile: 'set' })
    assert.ok(written.steps.every((step) => step.ok))
    assert.deepEqual(
      telegram.calls.slice(set).map((call) => call.method),
      [
        'setWebhook',
        'setMyDescription',
        'setMyDescription',
        'setMyShortDescription',
        'setMyShortDescription',
        'setMyCommands',
        'setMyCommands',
        'getMe',
      ],
    )
    assert.ok((await setupTelegramBot(config, webhook)).steps.every((step) => step.ok))
    for (const language of ['en', 'uk'] as const) {
      const description = TELEGRAM_PROFILE.description[language]
      const short = TELEGRAM_PROFILE.shortDescription[language]
      assert.ok(description.length <= 512 && short.length <= 120, language)
      assert.match(description, language === 'en' ? /conversation with the LUNKO server/ : /розмова з сервером LUNKO/)
      assert.match(short, language === 'en' ? /conversation with the LUNKO server/ : /розмова з сервером LUNKO/)
      assert.match(description, language === 'en' ? /never ask for your seed phrase/ : /ніколи не просимо сід-фразу/)
    }
    await assert.rejects(setupTelegramBot(config, 'http://edge.lunko.example/telegram/webhook'), /https/)
    await assert.rejects(
      setupTelegramBot(loadConfig({}).telegram, 'https://edge.lunko.example/telegram/webhook'),
      /needed/,
    )
  })
})
