// The site's reservation path against a running local Edge (`npm run dev:reservations`), the way the
// page and the app call it: a reserved top name and a look-alike of it, the invisible bot check, a
// secret Name Key and a passkey, status and its session, the card, the QR code that moves a name (the
// phone scans, the page confirms, the phone asks again), the same key a second time, the Telegram
// start link, deletion with a fresh proof only, and a passkey reservation's backup Name Key that
// moves the name by QR. Local only: it refuses any address but this
// computer's, and prints no key or code.
//
//   npm run smoke:reservations                      # http://127.0.0.1:8787
//   npm run smoke:reservations -- http://127.0.0.1:8788
//   npm run smoke:reservations -- --move <code>     # plays the phone: scans the QR code of a page
//                                                   # (the part after # in the page's QR link)
//
// With the bot on (a token and a webhook secret in Edge's settings), set SMOKE_TELEGRAM_SECRET to the
// same webhook secret and the smoke also plays Telegram: `/start <code>` from a made-up chat, then
// `/telegram/unlink`. Without the bot, the link answers "not yet" (503 telegram_not_ready).

import assert from 'node:assert/strict'
import { randomInt } from 'node:crypto'

import { solveChallenge, type Challenge } from 'altcha-lib'
import { deriveKey } from 'altcha-lib/algorithms/pbkdf2'

import {
  CODE_PATTERN,
  reservationMessage,
  transferMessage,
  type ProofBinding,
  type ReservationAction,
} from '../src/reservations.ts'
import { newKeys, signWith, type Keys } from '../test/fake-mainnet.ts'
import { SoftPasskey } from '../test/soft-passkey.ts'

const args = process.argv.slice(2)
const moveAt = args.indexOf('--move')
const moveCode = moveAt >= 0 ? args[moveAt + 1] : undefined
if (moveAt >= 0 && (moveCode === undefined || !CODE_PATTERN.test(moveCode))) {
  throw new Error('--move takes the code of a QR link: the 22 characters after # in …/move#<code>')
}
const base = (args.find((arg) => /^https?:\/\//.test(arg)) ?? 'http://127.0.0.1:8787').replace(/\/+$/, '')
const { hostname } = new URL(base)
if (hostname !== '127.0.0.1' && hostname !== 'localhost') {
  throw new Error('local Edge only: http://127.0.0.1:<port> or http://localhost:<port>')
}
/** The page the passkey answers for: one of the local Edge's PASSKEY_ORIGINS. */
const origin = process.env.SMOKE_ORIGIN?.trim() || 'http://localhost:5180'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any

async function call(
  method: 'GET' | 'POST',
  path: string,
  body?: unknown,
  extraHeaders: Record<string, string> = {},
): Promise<{ status: number; body: Json }> {
  const response = await fetch(`${base}${path}`, {
    method,
    headers: { ...(body === undefined ? { origin } : { 'content-type': 'application/json', origin }), ...extraHeaders },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })
  return { status: response.status, body: await response.json() }
}

/** The webhook secret of a local bot, when the smoke should play Telegram too. Never printed. */
const telegramSecret = process.env.SMOKE_TELEGRAM_SECRET?.trim() || undefined
/**
 * The scheduler's secret of the local Edge (its CRON_SECRET): /health gives its full report, the
 * state of reservations included, only with it. Never printed.
 */
const cronSecret = process.env.SMOKE_CRON_SECRET?.trim() || undefined

function line(step: string, status: number, fields: Record<string, unknown> = {}) {
  const shown = Object.entries(fields)
    .map(([key, value]) => `${key} ${typeof value === 'string' ? value : JSON.stringify(value)}`)
    .join(' · ')
  console.log(`${step} -> ${status}${shown ? ` · ${shown}` : ''}`)
}

/** A test name nobody else uses: `smoke_` and six letters. */
const testHandle = () =>
  `smoke_${Array.from({ length: 6 }, () => 'abcdefghijklmnopqrstuvwxyz'[randomInt(26)]).join('')}`

async function nonce(): Promise<string> {
  const { body } = await call('POST', '/auth/challenge', {})
  return body.nonce as string
}

async function pow(): Promise<string> {
  const { body: challenge } = await call('GET', '/reservations/pow')
  const solution = await solveChallenge({ challenge: challenge as Challenge, deriveKey })
  assert.ok(solution, 'the bot check has an answer')
  return Buffer.from(JSON.stringify({ challenge, solution }), 'utf8').toString('base64')
}

function keyProof(key: Keys, action: ReservationAction, given: string, extra: ProofBinding = {}) {
  return {
    kind: 'key',
    publicKey: key.hex,
    nonce: given,
    signature: signWith(key, reservationMessage(action, given, extra)).toString('hex'),
  }
}

async function passkeyProof(passkey: SoftPasskey, action: ReservationAction) {
  const { body } = await call('POST', '/reservations/passkey/challenge', { action })
  return { kind: 'passkey', response: passkey.authenticate(body.options) }
}

async function main() {
  const health = await call('GET', '/health', undefined, cronSecret ? { authorization: `Bearer ${cronSecret}` } : {})
  line('GET /health', health.status, { version: health.body.version, reservations: health.body.reservations })
  const challenge = await call('GET', '/reservations/pow')
  line('GET /reservations/pow', challenge.status, { work: challenge.body.parameters?.data?.work })
  assert.equal(challenge.status, 200)
  assert.equal(challenge.body.parameters?.data?.work, 1, 'a quiet network: the usual work, signed into the challenge')
  assert.equal(health.status, 200)

  // 0. The reserve: a top name and a look-alike of it answer `reserved` with their group, and neither
  // can be reserved; the refusal comes before any proof is spent.
  for (const name of ['bitcoin', 'b1tc0in', 'kyiv', 'google']) {
    const top = await call('GET', `/names/${name}`)
    line(`GET /names/${name}`, top.status, {
      available: top.body.available,
      reason: top.body.reason,
      group: top.body.group,
    })
    assert.equal(top.body.reason, 'reserved')
  }
  const reserveKey = newKeys()
  const reserveNonce = await nonce()
  const refused = await call('POST', '/reservations', {
    handle: 'b1tc0in',
    color: 'lime',
    pow: 'unused',
    key: keyProof(reserveKey, 'reserve', reserveNonce, { handle: 'b1tc0in' }),
  })
  line('POST /reservations (look-alike of a top name)', refused.status, { error: refused.body.error })
  assert.equal(refused.status, 409)
  assert.equal(refused.body.error, 'reserved')

  // 1. A secret Name Key: reserve, status, card.
  const key = newKeys()
  const handle = testHandle()
  const before = await call('GET', `/names/${handle}`)
  line('GET /names/<test name>', before.status, { available: before.body.available })
  assert.equal(before.body.available, true)

  const signed = await nonce()
  const reserved = await call('POST', '/reservations', {
    handle,
    color: 'lime',
    pow: await pow(),
    key: keyProof(key, 'reserve', signed, { handle }),
  })
  line('POST /reservations (secret key)', reserved.status, {
    memberNo: reserved.body.memberNo,
    founder: reserved.body.founder,
    keyKind: reserved.body.keyKind,
    wave: reserved.body.wave,
  })
  assert.equal(reserved.status, 201)

  const taken = await call('GET', `/names/${handle}`)
  line('GET /names/<reserved name>', taken.status, { available: taken.body.available, reason: taken.body.reason })
  assert.equal(taken.body.reason, 'taken')

  const status = await call('POST', '/reservations/status', { proof: keyProof(key, 'status', await nonce()) })
  line('POST /reservations/status (key)', status.status, {
    wave: status.body.wave,
    waveOpen: status.body.waveOpen,
    session: status.body.session ? 'issued' : 'none',
  })
  assert.equal(status.status, 200)

  const card = await call('GET', `/cards/${reserved.body.card as string}`)
  line('GET /cards/<card>', card.status, { color: card.body.color, founder: card.body.founder })
  assert.equal(card.status, 200)

  // 2. Moving the name: the page shows a QR, the app scans it and signs with its device key, the page
  // with the Name Key confirms, and the app, asking again, hears that the name is its own.
  const code = await call('POST', '/reservations/transfer-code', {
    proof: keyProof(key, 'transfer_code', await nonce()),
  })
  line('POST /reservations/transfer-code', code.status, {
    url: String(code.body.url).replace(/#.*/, '#<code>'),
    expiresAt: code.body.expiresAt,
  })
  assert.equal(code.status, 201)

  const waiting = await call('GET', `/reservations/handoff/${code.body.watch as string}`)
  line('GET /reservations/handoff/<watch>', waiting.status, { state: waiting.body.state })
  assert.equal(waiting.body.state, 'waiting')

  const device = newKeys()
  const scan = async () => {
    const given = await nonce()
    return call('POST', '/reservations/transfer', {
      device: {
        publicKey: device.hex,
        nonce: given,
        signature: signWith(device, transferMessage(given)).toString('hex'),
      },
      proof: { kind: 'code', code: code.body.code },
    })
  }
  const scanned = await scan()
  line('POST /reservations/transfer (QR code, the phone)', scanned.status, { status: scanned.body.status })
  assert.equal(scanned.status, 202)
  assert.equal(scanned.body.status, 'waiting_confirmation')

  const toConfirm = await call('GET', `/reservations/handoff/${code.body.watch as string}`)
  line('GET /reservations/handoff/<watch>', toConfirm.status, {
    state: toConfirm.body.state,
    device: toConfirm.body.device ? 'tag shown' : 'none',
  })
  assert.equal(toConfirm.body.state, 'confirm')

  // A session left open on a screen does not give the name away: only a fresh proof of the Name Key.
  const confirmBySession = await call('POST', '/reservations/transfer/confirm', {
    watch: code.body.watch,
    accept: true,
    proof: { kind: 'session', token: status.body.session.token },
  })
  line('POST /reservations/transfer/confirm (session)', confirmBySession.status, { error: confirmBySession.body.error })
  assert.equal(confirmBySession.status, 400)
  assert.equal(confirmBySession.body.error, 'invalid_proof')

  const confirmed = await call('POST', '/reservations/transfer/confirm', {
    watch: code.body.watch,
    accept: true,
    proof: keyProof(key, 'transfer_confirm', await nonce()),
  })
  line('POST /reservations/transfer/confirm (the page, Name Key)', confirmed.status, {
    status: confirmed.body.status,
    founder: confirmed.body.founder,
  })
  assert.equal(confirmed.status, 200)
  assert.equal(confirmed.body.status, 'transferred')

  const moved = await scan()
  line('POST /reservations/transfer (QR code, the phone asks again)', moved.status, { status: moved.body.status })
  assert.equal(moved.status, 200)
  assert.equal(moved.body.status, 'transferred')

  const used = await call('GET', `/reservations/handoff/${code.body.watch as string}`)
  line('GET /reservations/handoff/<watch>', used.status, { state: used.body.state })
  assert.equal(used.body.state, 'used')

  const again = await call('POST', '/reservations/status', { proof: keyProof(key, 'status', await nonce()) })
  line('POST /reservations/status, same key after the move', again.status, { error: again.body.error })
  assert.equal(again.status, 404)

  const secondDevice = newKeys()
  const secondNonce = await nonce()
  const twice = await call('POST', '/reservations/transfer', {
    device: {
      publicKey: secondDevice.hex,
      nonce: secondNonce,
      signature: signWith(secondDevice, transferMessage(secondNonce)).toString('hex'),
    },
    proof: keyProof(key, 'transfer', secondNonce, { device: secondDevice.hex }),
  })
  line('POST /reservations/transfer, same key to another device', twice.status, { error: twice.body.error })
  assert.equal(twice.status, 404)

  const inApp = await call('GET', `/names/${handle}`)
  line('GET /names/<moved name>', inApp.status, { available: inApp.body.available, reason: inApp.body.reason })
  assert.equal(inApp.body.reason, 'taken')

  // 3. A passkey: reserve, status by passkey, the Telegram start link, then delete: the session from
  // the status answer is not enough, a fresh passkey proof is.
  const passkey = new SoftPasskey(origin)
  const passkeyHandle = testHandle()
  const { body: options } = await call('POST', '/reservations/passkey/options', { locale: 'uk' })
  const withPasskey = await call('POST', '/reservations', {
    handle: passkeyHandle,
    color: 'iris',
    pow: await pow(),
    key: { kind: 'passkey', response: passkey.register(options.options) },
  })
  line('POST /reservations (passkey)', withPasskey.status, {
    keyKind: withPasskey.body.keyKind,
    wave: withPasskey.body.wave,
  })
  assert.equal(withPasskey.status, 201)

  const passkeyStatus = await call('POST', '/reservations/status', { proof: await passkeyProof(passkey, 'status') })
  line('POST /reservations/status (passkey)', passkeyStatus.status, {
    session: passkeyStatus.body.session ? 'issued' : 'none',
  })
  assert.equal(passkeyStatus.status, 200)

  const session = { kind: 'session', token: passkeyStatus.body.session.token }
  await telegram(session, health.body.reservations?.telegram === 'ready', passkeyHandle)

  const bySession = await call('POST', '/reservations/delete', { proof: session })
  line('POST /reservations/delete (session)', bySession.status, { error: bySession.body.error })
  assert.equal(bySession.status, 400)

  const deleted = await call('POST', '/reservations/delete', { proof: await passkeyProof(passkey, 'delete') })
  line('POST /reservations/delete (fresh passkey proof)', deleted.status, { deleted: deleted.body.deleted })
  assert.equal(deleted.status, 200)

  const freed = await call('GET', `/names/${passkeyHandle}`)
  line('GET /names/<deleted name>', freed.status, { available: freed.body.available })
  assert.equal(freed.body.available, true)

  await backupKey()
  console.log('reservation smoke: all steps passed')
}

/**
 * 4. A passkey reservation with a backup Name Key: the passkey adds it, the backup key reads the status
 * and moves the name by QR, and afterwards neither the passkey nor the backup key holds anything.
 */
async function backupKey() {
  const passkey = new SoftPasskey(origin)
  const handle = testHandle()
  const { body: options } = await call('POST', '/reservations/passkey/options', { locale: 'en' })
  const reserved = await call('POST', '/reservations', {
    handle,
    color: 'iris',
    pow: await pow(),
    key: { kind: 'passkey', response: passkey.register(options.options) },
  })
  line('POST /reservations (passkey, for a backup key)', reserved.status, { keyKind: reserved.body.keyKind })
  assert.equal(reserved.status, 201)

  const backup = newKeys()
  const added = await call('POST', '/reservations/backup-key', {
    proof: await passkeyProof(passkey, 'backup_key'),
    key: keyProof(backup, 'backup_key', await nonce()),
  })
  line('POST /reservations/backup-key (fresh passkey proof)', added.status, { backupKey: added.body.backupKey })
  assert.equal(added.status, 200)
  assert.equal(added.body.backupKey, true)

  const byBackup = await call('POST', '/reservations/status', { proof: keyProof(backup, 'status', await nonce()) })
  line('POST /reservations/status (backup key)', byBackup.status, {
    keyKind: byBackup.body.keyKind,
    backupKey: byBackup.body.backupKey,
    sameName: byBackup.body.handle === handle,
  })
  assert.equal(byBackup.status, 200)
  assert.equal(byBackup.body.handle, handle)

  const code = await call('POST', '/reservations/transfer-code', {
    proof: keyProof(backup, 'transfer_code', await nonce()),
  })
  line('POST /reservations/transfer-code (backup key)', code.status, {
    url: String(code.body.url).replace(/#.*/, '#<code>'),
  })
  assert.equal(code.status, 201)
  const device = newKeys()
  const scan = async () => {
    const given = await nonce()
    return call('POST', '/reservations/transfer', {
      device: {
        publicKey: device.hex,
        nonce: given,
        signature: signWith(device, transferMessage(given)).toString('hex'),
      },
      proof: { kind: 'code', code: code.body.code },
    })
  }
  const scanned = await scan()
  line('POST /reservations/transfer (QR code, the phone)', scanned.status, { status: scanned.body.status })
  assert.equal(scanned.status, 202)
  const confirmed = await call('POST', '/reservations/transfer/confirm', {
    watch: code.body.watch,
    accept: true,
    proof: keyProof(backup, 'transfer_confirm', await nonce()),
  })
  line('POST /reservations/transfer/confirm (the page, backup key)', confirmed.status, {
    status: confirmed.body.status,
  })
  assert.equal(confirmed.status, 200)
  const moved = await scan()
  line('POST /reservations/transfer (QR code, the phone asks again)', moved.status, { status: moved.body.status })
  assert.equal(moved.status, 200)

  const byPasskey = await call('POST', '/reservations/status', { proof: await passkeyProof(passkey, 'status') })
  line('POST /reservations/status, the passkey after the move', byPasskey.status, { error: byPasskey.body.error })
  assert.equal(byPasskey.status, 404)
  assert.equal(byPasskey.body.error, 'no_reservation')
  const backupAgain = await call('POST', '/reservations/status', { proof: keyProof(backup, 'status', await nonce()) })
  line('POST /reservations/status, the backup key after the move', backupAgain.status, {
    error: backupAgain.body.error,
  })
  assert.equal(backupAgain.status, 404)
  assert.equal(backupAgain.body.error, 'no_reservation')
}

/**
 * The Telegram start link. Without the bot: "not yet", before any proof is spent. With it: a t.me link
 * that carries a one-time code and nothing else; with SMOKE_TELEGRAM_SECRET, a made-up chat presses
 * Start, the status shows the chat connected, and unlink forgets it.
 */
async function telegram(proof: unknown, ready: boolean, handle: string) {
  const link = await call('POST', '/telegram/link', { locale: 'uk', proof })
  if (!ready) {
    line('POST /telegram/link (no bot token)', link.status, { error: link.body.error })
    assert.equal(link.status, 503)
    assert.equal(link.body.error, 'telegram_not_ready')
    return
  }
  const url = String(link.body.url)
  line('POST /telegram/link', link.status, {
    url: url.replace(/start=.*/, 'start=<code>'),
    expiresAt: link.body.expiresAt,
  })
  assert.equal(link.status, 201)
  assert.match(url, /^https:\/\/t\.me\/[A-Za-z0-9_]+bot\?start=[A-Za-z0-9_-]{22}$/i)
  assert.ok(!url.includes(handle), 'the link never carries the name')
  if (!telegramSecret) return

  const startCode = url.slice(url.indexOf('start=') + 'start='.length)
  const chatId = randomInt(100_000_000, 2_000_000_000)
  const update = (text: string) => ({
    update_id: randomInt(1, 1_000_000),
    message: {
      message_id: 1,
      date: Math.floor(Date.now() / 1000),
      chat: { id: chatId, type: 'private' },
      from: { id: chatId, language_code: 'uk' },
      text,
    },
  })
  const noSecret = await call('POST', '/telegram/webhook', update(`/start ${startCode}`))
  line('POST /telegram/webhook (no secret header)', noSecret.status, { error: noSecret.body.error })
  assert.equal(noSecret.status, 401)

  const started = await call('POST', '/telegram/webhook', update(`/start ${startCode}`), {
    'x-telegram-bot-api-secret-token': telegramSecret,
  })
  const says = String(started.body.text ?? '')
  line('POST /telegram/webhook (/start <code>)', started.status, {
    method: started.body.method,
    names: says.includes('сервер') ? 'a conversation with our server' : 'no server line',
  })
  assert.equal(started.status, 200)
  assert.equal(started.body.method, 'sendMessage')
  assert.ok(says.includes('Це розмова з сервером LUNKO.'), 'the bot says it is our server')

  const connected = await call('POST', '/reservations/status', { proof })
  line('POST /reservations/status (session)', connected.status, { telegram: connected.body.telegram })
  assert.equal(connected.body.telegram?.connected, true)

  const unlinked = await call('POST', '/telegram/unlink', { proof })
  line('POST /telegram/unlink', unlinked.status, { connected: unlinked.body.connected })
  assert.equal(unlinked.body.connected, false)
}

/**
 * What the app does after scanning the page's QR: signs with a new device key, then asks again every
 * two seconds while the page decides (two minutes at most).
 */
async function moveLikeThePhone(code: string) {
  const device = newKeys()
  const ask = async () => {
    const given = await nonce()
    return call('POST', '/reservations/transfer', {
      device: {
        publicKey: device.hex,
        nonce: given,
        signature: signWith(device, transferMessage(given)).toString('hex'),
      },
      proof: { kind: 'code', code },
    })
  }
  let moved = await ask()
  for (let tries = 0; moved.status === 202 && tries < 60; tries += 1) {
    if (tries === 0)
      line('POST /reservations/transfer (QR code, a new device key)', moved.status, { status: moved.body.status })
    await new Promise((resolve) => setTimeout(resolve, 2_000))
    moved = await ask()
  }
  line('POST /reservations/transfer (QR code, a new device key)', moved.status, {
    status: moved.body.status ?? null,
    error: moved.body.error ?? null,
    memberNo: moved.body.memberNo ?? null,
  })
  if (moved.status !== 200) process.exitCode = 1
}

await (moveCode === undefined ? main() : moveLikeThePhone(moveCode))
