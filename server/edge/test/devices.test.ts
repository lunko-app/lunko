// Devices and the recovery key (src/devices.ts, src/device-routes.ts) with `DEVICES=on`, on memory stores:
// the move from an old code, a new phone by the recovery key, a device by QR, revoking, leaving, the list
// and replacing the recovery key. And the one step every route takes from a device key to its account: a
// revoked key gets `401 device_revoked` on every route that reads a device key, the list taken from the
// router itself, so a new route that forgets the step fails here.

import assert from 'node:assert/strict'
import { createHash, createHmac, randomBytes } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { describe, it } from 'node:test'

import { createEdgeApp, type EdgeDeps } from '../src/app.ts'
import { keySubject, SIGNED_MESSAGE } from '../src/auth.ts'
import { loadConfig } from '../src/config.ts'
import { MAX_ACTIVE_DEVICES, MAX_DEVICE_ROWS, MemoryDeviceStore, OFFER_TTL_MS } from '../src/devices.ts'
import { MemoryInboxStore } from '../src/inboxes.ts'
import { MemoryNameStore } from '../src/names.ts'
import { MemoryReservationStore, transferMessage } from '../src/reservations.ts'
import { signInMessageText, type WalletChallenge } from '../src/siws.ts'
import { MemoryWalletStore } from '../src/wallets.ts'
import { newIdentity, signAsIdentity, type Identity } from './fake-identity.ts'
import { MAINNET, newKeys, signWith, type Keys } from './fake-mainnet.ts'

const json = async (response: Response): Promise<any> => response.json()
const START = Date.parse('2026-12-16T10:00:00Z')
const CRON_SECRET = 'c'.repeat(32)
const sign = (keys: Keys, text: string) => signWith(keys, text).toString('hex')
const sha256 = (text: string) => createHash('sha256').update(text, 'utf8').digest('hex')

/** The stores one Edge runs on; a second Edge on the same ones plays a redeploy with other settings. */
function newStores() {
  const clock = { now: START }
  const now = () => clock.now
  return {
    clock,
    devices: new MemoryDeviceStore(now),
    inboxes: new MemoryInboxStore(now),
    names: new MemoryNameStore(now),
    now,
    wallets: new MemoryWalletStore(now),
  }
}

async function startEdge(
  options: {
    notifications?: EdgeDeps['notifications']
    logger?: (line: string) => void
    devices?: boolean
    stores?: ReturnType<typeof newStores>
  } = {},
) {
  const stores = options.stores ?? newStores()
  const { clock, devices, inboxes, names, now, wallets } = stores
  const config = loadConfig({
    AUTH_CHALLENGE_SECRET: randomBytes(32).toString('base64url'),
    CRON_SECRET,
    DEVICES: options.devices === false ? 'off' : 'on',
    OPEN_WAVE: '3',
    RATE_LIMIT_PER_MINUTE: '1000000',
    RESERVATIONS: 'on',
    RPC_MAINNET_URL: MAINNET,
    SKR_HOLD_UNTIL: '2026-01-01T00:00:00Z',
    TELEGRAM_FEEDBACK_BOT_TOKEN: `12345:${'a'.repeat(35)}`,
    TELEGRAM_FEEDBACK_CHAT_ID: '12345',
  })
  const app = createEdgeApp(config, {
    notifications: options.notifications,
    devices,
    fetchImpl: async () => {
      throw new Error('these routes call no provider')
    },
    inboxes,
    log: options.logger ?? (() => undefined),
    names,
    now,
    reservations: new MemoryReservationStore(names, now),
    wallets,
  })
  const server = createServer((req, res) => void app.handle(req, res))
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  const post = (path: string, body: unknown) =>
    fetch(`${base}${path}`, {
      body: JSON.stringify(body),
      headers: { 'content-type': 'application/json' },
      method: 'POST',
    })
  const cron = () => fetch(`${base}/cron/sweep`, { headers: { authorization: `Bearer ${CRON_SECRET}` } })
  return { base, app, clock, cron, post, stores, close: () => server.close() }
}

type Edge = Awaited<ReturnType<typeof startEdge>>

async function nonceOf(edge: Edge): Promise<string> {
  return (await json(await edge.post('/auth/challenge', {}))).nonce as string
}

/** A signed body: the device key's signature over `message(nonce)`, with `extra` beside it. */
async function signed(edge: Edge, keys: Keys, message: (nonce: string) => string, extra: object = {}) {
  const nonce = await nonceOf(edge)
  return { ...extra, nonce, publicKey: keys.hex, signature: sign(keys, message(nonce)) }
}

interface Person {
  device: Keys
  handle: string
  identity: Identity
}

/** A person with a @name and a bound inbox, as the app of 1.1.1–1.2.0 makes one. */
async function person(edge: Edge, handle: string): Promise<Person> {
  const device = newKeys()
  const claimed = await edge.post(
    '/names',
    await signed(edge, device, (nonce) => SIGNED_MESSAGE.nameClaim(handle, nonce), { handle }),
  )
  assert.equal(claimed.status, 201, `claim ${handle}`)
  const identity = newIdentity()
  const nonce = await nonceOf(edge)
  const text = SIGNED_MESSAGE.inboxBind(handle, identity.inboxId, nonce)
  const bound = await edge.post('/inbox/bind', {
    identitySignature: signAsIdentity(identity, text),
    inboxId: identity.inboxId,
    nonce,
    publicKey: device.hex,
    signature: sign(device, text),
  })
  assert.equal(bound.status, 200, `bind ${handle}`)
  return { device, handle, identity }
}

async function setRecovery(edge: Edge, device: Keys, recovery: Keys, next?: Keys) {
  const nonce = await nonceOf(edge)
  const text = SIGNED_MESSAGE.recoverySet(recovery.hex, next?.hex ?? null, nonce)
  return edge.post('/account/recovery', {
    nonce,
    publicKey: device.hex,
    recoveryKey: recovery.hex,
    recoverySignature: sign(recovery, text),
    signature: sign(device, text),
    ...(next ? { next: { publicKey: next.hex, signature: sign(next, text) } } : {}),
  })
}

async function restore(edge: Edge, device: Keys, recovery: Keys) {
  const nonce = await nonceOf(edge)
  const text = SIGNED_MESSAGE.accountRestore(recovery.hex, null, nonce)
  return edge.post('/account/restore', {
    nonce,
    publicKey: device.hex,
    recoveryKey: recovery.hex,
    recoverySignature: sign(recovery, text),
    signature: sign(device, text),
  })
}

async function revoke(edge: Edge, device: Keys, recovery: Keys, subjects: string[]) {
  const nonce = await nonceOf(edge)
  const text = SIGNED_MESSAGE.devicesRevoke(subjects, nonce)
  return edge.post('/devices/revoke', {
    devices: subjects,
    nonce,
    publicKey: device.hex,
    recoveryKey: recovery.hex,
    recoverySignature: sign(recovery, text),
    signature: sign(device, text),
  })
}

async function list(edge: Edge, device: Keys) {
  return edge.post('/devices', await signed(edge, device, SIGNED_MESSAGE.devicesList))
}

/** Links `device` to the account of `from` by QR: the offer under the QR's secret, the new device answers. */
async function linkByQr(edge: Edge, from: Person, device: Keys): Promise<Response> {
  const identity = newIdentity()
  const text = `XMTP : Authenticate to inbox\n\nInbox ID: ${from.identity.inboxId}\n\n- Link address to inbox: ${identity.address}`
  const mac = createHmac('sha256', randomBytes(32)).update(text, 'utf8').digest('hex')
  const offered = await edge.post(
    '/devices/offer',
    await signed(edge, from.device, (nonce) => SIGNED_MESSAGE.deviceOffer(device.hex, sha256(text), mac, nonce), {
      device: device.hex,
      mac,
      text,
    }),
  )
  if (offered.status !== 200) return offered
  const identitySignature = signAsIdentity(identity, text)
  return edge.post(
    '/devices/approve',
    await signed(edge, device, (nonce) => SIGNED_MESSAGE.deviceApprove(sha256(identitySignature), nonce), {
      identitySignature,
    }),
  )
}

const subjectOf = (keys: Keys) => keySubject(Buffer.from(keys.hex, 'hex'))

/** Reads the account's switch for search by @name: any route that needs a live device key would do. */
async function readFindable(edge: Edge, device: Keys) {
  return edge.post('/names/findable', await signed(edge, device, (nonce) => SIGNED_MESSAGE.findable('read', nonce)))
}

async function errorOf(response: Response): Promise<string> {
  return ((await json(response)) as { error: string }).error
}

/** A new key that claims `handle`, with no inbox and no recovery key. */
async function claimName(edge: Edge, handle: string): Promise<Keys> {
  const device = newKeys()
  const claimed = await edge.post(
    '/names',
    await signed(edge, device, (nonce) => SIGNED_MESSAGE.nameClaim(handle, nonce), { handle }),
  )
  assert.equal(claimed.status, 201, `claim ${handle}`)
  return device
}

async function deleteAccount(edge: Edge, device: Keys, handle: string) {
  return edge.post(
    '/account/delete',
    await signed(edge, device, (nonce) => SIGNED_MESSAGE.accountDelete(handle, nonce), { handle }),
  )
}

/** A return by the recovery key on the new device `device`, naming the @name of the hold or not. */
async function restoreNamed(edge: Edge, device: Keys, recovery: Keys, handle: string | null) {
  const nonce = await nonceOf(edge)
  const text = SIGNED_MESSAGE.accountRestore(recovery.hex, handle, nonce)
  return edge.post('/account/restore', {
    ...(handle === null ? {} : { handle }),
    nonce,
    publicKey: device.hex,
    recoveryKey: recovery.hex,
    recoverySignature: sign(recovery, text),
    signature: sign(device, text),
  })
}

async function replaceRecovery(edge: Edge, device: Keys, from: Keys, to: Keys) {
  const nonce = await nonceOf(edge)
  const text = SIGNED_MESSAGE.recoveryReplace(to.hex, from.hex, nonce)
  return edge.post('/account/recovery', {
    nonce,
    publicKey: device.hex,
    recoveryKey: to.hex,
    recoverySignature: sign(to, text),
    replaces: { publicKey: from.hex, signature: sign(from, text) },
    signature: sign(device, text),
  })
}

/** `device` binds `handle` to `inboxId`; `identity` signs for the inbox, and `recovery`, if given, beside them. */
async function bindAs(
  edge: Edge,
  device: Keys,
  handle: string,
  inboxId: string,
  identity: Identity,
  recovery: Keys | null,
) {
  const nonce = await nonceOf(edge)
  const text = SIGNED_MESSAGE.inboxBind(handle, inboxId, nonce)
  return edge.post('/inbox/bind', {
    identitySignature: signAsIdentity(identity, text),
    inboxId,
    nonce,
    publicKey: device.hex,
    signature: sign(device, text),
    ...(recovery ? { recoveryKey: recovery.hex, recoverySignature: sign(recovery, text) } : {}),
  })
}

describe('devices and the recovery key', () => {
  it('sets the recovery key of a new account: its device stays, and the list shows it', async () => {
    const edge = await startEdge()
    try {
      const owner = await person(edge, 'olena_k')
      const recovery = newKeys()
      const set = await setRecovery(edge, owner.device, recovery)
      assert.equal(set.status, 200)
      assert.deepEqual(await json(set), { set: true, moved: false })
      const listed = await json(await list(edge, owner.device))
      assert.equal(listed.recovery, true)
      assert.equal(listed.devices.length, 1)
      assert.deepEqual(
        { ...listed.devices[0], addedAt: undefined },
        {
          subject: keySubject(Buffer.from(owner.device.hex, 'hex')),
          via: 'first',
          revokedAt: null,
          self: true,
          addedAt: undefined,
        },
      )
      // A second set is refused, and so is the same recovery key for another account.
      assert.equal(await errorOf(await setRecovery(edge, owner.device, newKeys())), 'recovery_exists')
      const other = await person(edge, 'marta_s')
      assert.equal(await errorOf(await setRecovery(edge, other.device, recovery)), 'recovery_key_taken')
    } finally {
      edge.close()
    }
  })

  it('moves an account of an old code: the old key gets 401 everywhere, the next key acts for the account', async () => {
    const edge = await startEdge()
    try {
      const owner = await person(edge, 'olena_k')
      const recovery = newKeys()
      const next = newKeys()
      const moved = await setRecovery(edge, owner.device, recovery, next)
      assert.equal(moved.status, 200)
      assert.deepEqual(await json(moved), { set: true, moved: true })
      const old = await readFindable(edge, owner.device)
      assert.equal(old.status, 401)
      assert.equal(await errorOf(old), 'device_revoked')
      assert.equal((await readFindable(edge, next)).status, 200)
      // The old code cannot take the name back either: the claim with its key is refused.
      const claim = await edge.post(
        '/names',
        await signed(edge, owner.device, (nonce) => SIGNED_MESSAGE.nameClaim('olena_k', nonce), { handle: 'olena_k' }),
      )
      assert.equal(claim.status, 401)
      const listed = await json(await list(edge, next))
      assert.deepEqual(
        listed.devices.map((device: { via: string; revokedAt: string | null; self: boolean }) => [
          device.via,
          device.revokedAt !== null,
          device.self,
        ]),
        [
          ['first', true, false],
          ['move', false, true],
        ],
      )
    } finally {
      edge.close()
    }
  })

  it('refuses a next key that holds a @name, and a recovery text signed by another key', async () => {
    const edge = await startEdge()
    try {
      const owner = await person(edge, 'olena_k')
      const other = await person(edge, 'marta_s')
      assert.equal(await errorOf(await setRecovery(edge, owner.device, newKeys(), other.device)), 'key_has_name')
      const recovery = newKeys()
      const nonce = await nonceOf(edge)
      const text = SIGNED_MESSAGE.recoverySet(recovery.hex, null, nonce)
      const forged = await edge.post('/account/recovery', {
        nonce,
        publicKey: owner.device.hex,
        recoveryKey: recovery.hex,
        recoverySignature: sign(newKeys(), text),
        signature: sign(owner.device, text),
      })
      assert.equal(forged.status, 401)
      assert.equal(await errorOf(forged), 'invalid_signature')
    } finally {
      edge.close()
    }
  })

  it('opens the same account on a new phone by the recovery key: the same @name and inbox, no @name asked', async () => {
    const edge = await startEdge()
    try {
      const owner = await person(edge, 'olena_k')
      const recovery = newKeys()
      await setRecovery(edge, owner.device, recovery)
      const phone = newKeys()
      const restored = await restore(edge, phone, recovery)
      assert.equal(restored.status, 200)
      assert.deepEqual(await json(restored), { handle: 'olena_k', inboxId: owner.identity.inboxId })
      assert.equal((await readFindable(edge, phone)).status, 200)
      // Again: the same answer, nothing added twice.
      assert.equal((await restore(edge, phone, recovery)).status, 200)
      const listed = await json(await list(edge, phone))
      assert.deepEqual(
        listed.devices.map((device: { via: string }) => device.via),
        ['first', 'code'],
      )
      assert.equal(await errorOf(await restore(edge, newKeys(), newKeys())), 'no_account')
      const named = await person(edge, 'marta_s')
      assert.equal(await errorOf(await restore(edge, named.device, recovery)), 'key_has_name')
    } finally {
      edge.close()
    }
  })

  it(`links by QR up to ${MAX_ACTIVE_DEVICES} devices; a stolen phone that filled them cannot lock out the recovery key`, async () => {
    const edge = await startEdge()
    try {
      const owner = await person(edge, 'olena_k')
      const recovery = newKeys()
      await setRecovery(edge, owner.device, recovery)
      // The thief, with the stolen phone unlocked, links devices of their own by QR up to the limit.
      const linked: Keys[] = []
      for (let added = 1; added < MAX_ACTIVE_DEVICES; added += 1) {
        // Three offers stand at once at most: the thief waits them out.
        if (added % 3 === 0) edge.clock.now += OFFER_TTL_MS + 1_000
        const device = newKeys()
        assert.equal((await linkByQr(edge, owner, device)).status, 200, `link ${added}`)
        linked.push(device)
      }
      edge.clock.now += OFFER_TTL_MS + 1_000
      assert.equal(await errorOf(await linkByQr(edge, owner, newKeys())), 'too_many_devices')
      // The owner's new phone gets in by the recovery key all the same, sees every device, revokes the rest.
      const phone = newKeys()
      const restored = await restore(edge, phone, recovery)
      assert.equal(restored.status, 200)
      assert.equal((await json(restored)).handle, 'olena_k')
      const listed = await json(await list(edge, phone))
      const others = (listed.devices as { subject: string; revokedAt: string | null; self: boolean }[])
        .filter((device) => !device.self && device.revokedAt === null)
        .map((device) => device.subject)
      assert.deepEqual(others.sort(), [owner.device, ...linked].map(subjectOf).sort())
      assert.equal((await revoke(edge, phone, recovery, others)).status, 200)
      for (const device of [owner.device, ...linked]) {
        assert.equal(await errorOf(await readFindable(edge, device)), 'device_revoked')
      }
      assert.equal((await readFindable(edge, phone)).status, 200)
    } finally {
      edge.close()
    }
  })

  it(`keeps a QR to ${MAX_DEVICE_ROWS} devices in all, revoked ones too; the recovery key adds past that`, async () => {
    const devices = new MemoryDeviceStore(() => START)
    const account = `k1_${'a'.repeat(32)}`
    assert.equal(
      await devices.setRecovery({ account, recovery: `r1_${'b'.repeat(32)}`, device: account, next: null }),
      'set',
    )
    // The first device and 255 more, each revoked at once: 256 rows, one of them active.
    for (let added = 1; added < MAX_DEVICE_ROWS; added += 1) {
      const device = `k1_${added.toString().padStart(32, '0')}`
      assert.equal(await devices.addDevice(account, device), 'added')
      await devices.revoke(account, [device])
    }
    const late = `k1_${'c'.repeat(32)}`
    assert.equal(await devices.putOffer(account, late, { text: 'inbox text', mac: 'd'.repeat(64) }), 'stored')
    assert.deepEqual(await devices.answerOffer(late, 'e'.repeat(130)), { status: 'too_many' })
    assert.equal(await devices.addDevice(account, `k1_${'f'.repeat(32)}`), 'added')
  })

  it('adds a device by QR: an offer under the QR secret, the new device answers, the old one reads the answer', async () => {
    const edge = await startEdge()
    try {
      const owner = await person(edge, 'olena_k')
      await setRecovery(edge, owner.device, newKeys())
      const laptop = newKeys()
      const laptopIdentity = newIdentity()
      const secret = randomBytes(32)
      const text = `XMTP : Authenticate to inbox\n\nInbox ID: ${owner.identity.inboxId}\n\n- Link address to inbox: ${laptopIdentity.address}`
      const mac = createHmac('sha256', secret).update(text, 'utf8').digest('hex')
      const offered = await edge.post(
        '/devices/offer',
        await signed(edge, owner.device, (nonce) => SIGNED_MESSAGE.deviceOffer(laptop.hex, sha256(text), mac, nonce), {
          device: laptop.hex,
          mac,
          text,
        }),
      )
      assert.equal(offered.status, 200)
      const read = await json(
        await edge.post(
          '/devices/approve',
          await signed(edge, laptop, (nonce) => SIGNED_MESSAGE.deviceApprove(null, nonce)),
        ),
      )
      assert.deepEqual(read, { text, mac })
      // The new device checks the MAC with the QR's secret: Edge could not swap the inbox in the text.
      assert.equal(createHmac('sha256', secret).update(read.text, 'utf8').digest('hex'), read.mac)
      const identitySignature = signAsIdentity(laptopIdentity, text)
      const answered = await edge.post(
        '/devices/approve',
        await signed(edge, laptop, (nonce) => SIGNED_MESSAGE.deviceApprove(sha256(identitySignature), nonce), {
          identitySignature,
        }),
      )
      assert.equal(answered.status, 200)
      assert.deepEqual(await json(answered), { handle: 'olena_k', inboxId: owner.identity.inboxId })
      const answer = await json(
        await edge.post(
          '/devices/offer',
          await signed(edge, owner.device, (nonce) => SIGNED_MESSAGE.deviceOfferRead(laptop.hex, nonce), {
            device: laptop.hex,
          }),
        ),
      )
      assert.equal(answer.identitySignature, identitySignature)
      assert.equal((await readFindable(edge, laptop)).status, 200)
      const listed = await json(await list(edge, owner.device))
      assert.deepEqual(
        listed.devices.map((device: { via: string }) => device.via),
        ['first', 'qr'],
      )
    } finally {
      edge.close()
    }
  })

  it('lets a join the inbox never finished be tried again: the same key takes a new offer, never a revoked one', async () => {
    const devices = new MemoryDeviceStore(() => START)
    const account = `k1_${'a'.repeat(32)}`
    const other = `k1_${'b'.repeat(32)}`
    for (const item of [account, other]) {
      assert.equal(
        await devices.setRecovery({ account: item, recovery: `r1_${item.slice(3)}`, device: item, next: null }),
        'set',
      )
    }
    const laptop = `k1_${'c'.repeat(32)}`
    const offer = { text: 'inbox text', mac: 'd'.repeat(64) }
    assert.equal(await devices.putOffer(account, laptop, offer), 'stored')
    assert.deepEqual(await devices.answerOffer(laptop, 'e'.repeat(130)), { status: 'added' })
    // The account's device never applied the answer: a new QR, a new offer to the same key.
    assert.equal(await devices.putOffer(account, laptop, { ...offer, text: 'inbox text 2' }), 'stored')
    assert.equal((await devices.offerFor(laptop))?.identitySignature, null)
    assert.deepEqual(await devices.answerOffer(laptop, 'f'.repeat(130)), { status: 'already' })
    assert.equal((await devices.offerFor(laptop))?.identitySignature, 'f'.repeat(130))
    assert.equal((await devices.list(account)).filter((device) => device.subject === laptop).length, 1)
    assert.equal(await devices.putOffer(other, laptop, offer), 'listed')
    await devices.revoke(account, [laptop])
    assert.equal(await devices.putOffer(account, laptop, offer), 'listed')
  })

  it('lets an offer run out after two minutes, and offers nothing before the recovery key', async () => {
    const edge = await startEdge()
    try {
      const owner = await person(edge, 'olena_k')
      const laptop = newKeys()
      const offer = async () =>
        edge.post(
          '/devices/offer',
          await signed(
            edge,
            owner.device,
            (nonce) => SIGNED_MESSAGE.deviceOffer(laptop.hex, sha256('t'), 'a'.repeat(64), nonce),
            {
              device: laptop.hex,
              mac: 'a'.repeat(64),
              text: 't',
            },
          ),
        )
      assert.equal(await errorOf(await offer()), 'no_recovery_key')
      await setRecovery(edge, owner.device, newKeys())
      assert.equal((await offer()).status, 200)
      edge.clock.now += OFFER_TTL_MS + 1
      const late = await edge.post(
        '/devices/approve',
        await signed(edge, laptop, (nonce) => SIGNED_MESSAGE.deviceApprove(null, nonce)),
      )
      assert.equal(await errorOf(late), 'no_offer')
    } finally {
      edge.close()
    }
  })

  it('revokes a device by the recovery key only; the revoked key gets 401 and never comes back', async () => {
    const edge = await startEdge()
    try {
      const owner = await person(edge, 'olena_k')
      const recovery = newKeys()
      await setRecovery(edge, owner.device, recovery)
      const stolen = newKeys()
      await restore(edge, stolen, recovery)
      const subject = keySubject(Buffer.from(stolen.hex, 'hex'))
      assert.equal(await errorOf(await revoke(edge, owner.device, newKeys(), [subject])), 'not_your_recovery_key')
      const revoked = await revoke(edge, owner.device, recovery, [subject])
      assert.equal(revoked.status, 200)
      assert.deepEqual(await json(revoked), { revoked: [subject] })
      assert.equal(await errorOf(await readFindable(edge, stolen)), 'device_revoked')
      // Not even the recovery key brings a revoked key back.
      assert.equal(await errorOf(await restore(edge, stolen, recovery)), 'device_revoked')
      assert.equal((await readFindable(edge, owner.device)).status, 200)
    } finally {
      edge.close()
    }
  })

  it('lets a device leave by itself; an account without a recovery key has nothing to write', async () => {
    const edge = await startEdge()
    try {
      const owner = await person(edge, 'olena_k')
      const legacy = await json(
        await edge.post('/devices/leave', await signed(edge, owner.device, SIGNED_MESSAGE.deviceLeave)),
      )
      assert.deepEqual(legacy, { left: false })
      assert.equal((await readFindable(edge, owner.device)).status, 200)
      const recovery = newKeys()
      await setRecovery(edge, owner.device, recovery)
      const tablet = newKeys()
      await restore(edge, tablet, recovery)
      const left = await json(await edge.post('/devices/leave', await signed(edge, tablet, SIGNED_MESSAGE.deviceLeave)))
      assert.deepEqual(left, { left: true })
      assert.equal(await errorOf(await readFindable(edge, tablet)), 'device_revoked')
    } finally {
      edge.close()
    }
  })

  it('replaces the recovery key: the old one opens nothing, the new one opens the account', async () => {
    const edge = await startEdge()
    try {
      const owner = await person(edge, 'olena_k')
      const first = newKeys()
      await setRecovery(edge, owner.device, first)
      const second = newKeys()
      const nonce = await nonceOf(edge)
      const text = SIGNED_MESSAGE.recoveryReplace(second.hex, first.hex, nonce)
      const replaced = await edge.post('/account/recovery', {
        nonce,
        publicKey: owner.device.hex,
        recoveryKey: second.hex,
        recoverySignature: sign(second, text),
        replaces: { publicKey: first.hex, signature: sign(first, text) },
        signature: sign(owner.device, text),
      })
      assert.equal(replaced.status, 200)
      assert.equal(await errorOf(await restore(edge, newKeys(), first)), 'no_account')
      assert.equal((await restore(edge, newKeys(), second)).status, 200)
    } finally {
      edge.close()
    }
  })

  it('answers a set, a move and a replace asked again after a lost answer the same way, changing nothing', async () => {
    const edge = await startEdge()
    try {
      // A move: the phone asks again with the old key, which the first answer revoked.
      const mover = await person(edge, 'olena_k')
      const recovery = newKeys()
      const next = newKeys()
      assert.equal((await setRecovery(edge, mover.device, recovery, next)).status, 200)
      const again = await setRecovery(edge, mover.device, recovery, next)
      assert.equal(again.status, 200)
      assert.deepEqual(await json(again), { set: true, moved: true })
      assert.equal(await errorOf(await readFindable(edge, mover.device)), 'device_revoked', 'the old key stays revoked')
      assert.equal((await readFindable(edge, next)).status, 200)
      assert.equal(await errorOf(await setRecovery(edge, mover.device, recovery, newKeys())), 'device_revoked')
      assert.equal(await errorOf(await setRecovery(edge, mover.device, newKeys(), next)), 'device_revoked')

      // A plain set, and a replace.
      const owner = await person(edge, 'marta_s')
      const first = newKeys()
      assert.equal((await setRecovery(edge, owner.device, first)).status, 200)
      const twice = await setRecovery(edge, owner.device, first)
      assert.equal(twice.status, 200)
      assert.deepEqual(await json(twice), { set: true, moved: false })
      assert.equal(await errorOf(await setRecovery(edge, owner.device, newKeys())), 'recovery_exists')
      const second = newKeys()
      const replace = async () => {
        const nonce = await nonceOf(edge)
        const text = SIGNED_MESSAGE.recoveryReplace(second.hex, first.hex, nonce)
        return edge.post('/account/recovery', {
          nonce,
          publicKey: owner.device.hex,
          recoveryKey: second.hex,
          recoverySignature: sign(second, text),
          replaces: { publicKey: first.hex, signature: sign(first, text) },
          signature: sign(owner.device, text),
        })
      }
      assert.equal((await replace()).status, 200)
      const replacedAgain = await replace()
      assert.equal(replacedAgain.status, 200)
      assert.deepEqual(await json(replacedAgain), { replaced: true })
      assert.equal(await errorOf(await restore(edge, newKeys(), first)), 'no_account')
      assert.equal((await restore(edge, newKeys(), second)).status, 200)
    } finally {
      edge.close()
    }
  })

  it('takes the @name back from its hold by the recovery key when someone else deleted the account', async () => {
    const edge = await startEdge()
    try {
      const owner = await person(edge, 'olena_k')
      const recovery = newKeys()
      await setRecovery(edge, owner.device, recovery)
      const stolen = newKeys()
      await restore(edge, stolen, recovery)
      const deleted = await edge.post(
        '/account/delete',
        await signed(edge, stolen, (nonce) => SIGNED_MESSAGE.accountDelete('olena_k', nonce), { handle: 'olena_k' }),
      )
      assert.equal(deleted.status, 200)
      // The thief's key lost the account with it: it holds nothing now.
      assert.equal(await errorOf(await readFindable(edge, stolen)), 'no_name')
      const phone = newKeys()
      const restoreAs = async (handle: string | null) => {
        const nonce = await nonceOf(edge)
        const text = SIGNED_MESSAGE.accountRestore(recovery.hex, handle, nonce)
        return edge.post('/account/restore', {
          ...(handle === null ? {} : { handle }),
          nonce,
          publicKey: phone.hex,
          recoveryKey: recovery.hex,
          recoverySignature: sign(recovery, text),
          signature: sign(phone, text),
        })
      }
      assert.equal(await errorOf(await restoreAs(null)), 'handle_needed')
      assert.equal(await errorOf(await restoreAs('marta_s')), 'not_held')
      const back = await restoreAs('olena_k')
      assert.equal(back.status, 200)
      assert.deepEqual(await json(back), { handle: 'olena_k', inboxId: null })
      assert.equal((await readFindable(edge, phone)).status, 200)
      // A break before the inbox was bound: the same phone asks again and gets the same answer, with or without
      // the @name, never «this phone has a name of its own».
      const again = await restoreAs(null)
      assert.equal(again.status, 200)
      assert.deepEqual(await json(again), { handle: 'olena_k', inboxId: null })
      assert.equal((await restoreAs('olena_k')).status, 200)
      // The same recovery key holds the account again.
      assert.equal((await restore(edge, newKeys(), recovery)).status, 200)
      // A name deleted without a recovery key stays held from everyone.
      const plain = await person(edge, 'ivan_p')
      await edge.post(
        '/account/delete',
        await signed(edge, plain.device, (nonce) => SIGNED_MESSAGE.accountDelete('ivan_p', nonce), {
          handle: 'ivan_p',
        }),
      )
      assert.equal(await errorOf(await restore(edge, newKeys(), newKeys())), 'no_account')
    } finally {
      edge.close()
    }
  })

  it('binds the @name to an inbox only with the recovery key once the account has one', async () => {
    const edge = await startEdge()
    try {
      const owner = await person(edge, 'olena_k')
      const recovery = newKeys()
      await setRecovery(edge, owner.device, recovery)
      const thief = newKeys()
      await restore(edge, thief, recovery)
      const inbox = newIdentity()
      const bind = async (device: Keys, key: Keys | null) => {
        const nonce = await nonceOf(edge)
        const text = SIGNED_MESSAGE.inboxBind('olena_k', inbox.inboxId, nonce)
        return edge.post('/inbox/bind', {
          identitySignature: signAsIdentity(inbox, text),
          inboxId: inbox.inboxId,
          nonce,
          publicKey: device.hex,
          signature: sign(device, text),
          ...(key ? { recoveryKey: key.hex, recoverySignature: sign(key, text) } : {}),
        })
      }
      // A device of the account alone, even an unlocked stolen one, cannot move the name to its own inbox.
      assert.equal(await errorOf(await bind(thief, null)), 'recovery_key_needed')
      assert.equal(await errorOf(await bind(thief, newKeys())), 'not_your_recovery_key')
      const moved = await bind(owner.device, recovery)
      assert.equal(moved.status, 200)
      assert.equal((await json(moved)).inboxId, inbox.inboxId)
    } finally {
      edge.close()
    }
  })

  for (const setup of ['moved from an old code', 'whose recovery key was replaced'] as const) {
    it(`returns a deleted account ${setup} to the same inbox, and nobody else binds it meanwhile`, async () => {
      const edge = await startEdge()
      try {
        // The old phone's identity made the inbox, not the recovery key that brings the account back.
        const owner = await person(edge, 'olena_k')
        const inbox = owner.identity.inboxId
        let recovery = newKeys()
        let stolen = owner.device
        if (setup === 'moved from an old code') {
          stolen = newKeys()
          assert.equal((await setRecovery(edge, owner.device, recovery, stolen)).status, 200)
        } else {
          assert.equal((await setRecovery(edge, owner.device, recovery)).status, 200)
          const second = newKeys()
          assert.equal((await replaceRecovery(edge, owner.device, recovery, second)).status, 200)
          recovery = second
        }
        // A thief has the phone: its device key and the inbox's first identity. It deletes the account, takes a
        // new @name and binds the old inbox by that identity: refused while the hold keeps the inbox's mark.
        assert.equal((await deleteAccount(edge, stolen, 'olena_k')).status, 200)
        const thief = await claimName(edge, 'vlad_t')
        assert.equal(await errorOf(await bindAs(edge, thief, 'vlad_t', inbox, owner.identity, null)), 'inbox_taken')
        // The owner comes back on a new phone by the recovery key, and asks again after a break.
        const phone = newKeys()
        assert.equal(await errorOf(await restoreNamed(edge, phone, recovery, null)), 'handle_needed')
        const back = { handle: 'olena_k', inboxId: null }
        assert.deepEqual(await json(await restoreNamed(edge, phone, recovery, 'olena_k')), back)
        assert.deepEqual(await json(await restoreNamed(edge, phone, recovery, null)), back)
        // The mark came back with the name: the thief still cannot bind the inbox.
        assert.equal(await errorOf(await bindAs(edge, thief, 'vlad_t', inbox, owner.identity, null)), 'inbox_taken')
        // The recovery key's identity did not make the inbox: the mark vouches for this inbox and no other, and
        // only beside the recovery key's own signature.
        const keyIdentity = newIdentity()
        const elsewhere = newIdentity().inboxId
        assert.equal(
          await errorOf(await bindAs(edge, phone, 'olena_k', elsewhere, keyIdentity, recovery)),
          'inbox_not_yours',
        )
        assert.equal(
          await errorOf(await bindAs(edge, phone, 'olena_k', inbox, keyIdentity, null)),
          'recovery_key_needed',
        )
        assert.equal(
          await errorOf(await bindAs(edge, phone, 'olena_k', inbox, keyIdentity, newKeys())),
          'not_your_recovery_key',
        )
        const bound = await bindAs(edge, phone, 'olena_k', inbox, keyIdentity, recovery)
        assert.equal(bound.status, 200)
        assert.equal((await json(bound)).inboxId, inbox)
        // Asked again after a lost answer: the inbox is bound to this account already.
        assert.equal((await bindAs(edge, phone, 'olena_k', inbox, keyIdentity, recovery)).status, 200)
        assert.equal(await errorOf(await bindAs(edge, thief, 'vlad_t', inbox, owner.identity, null)), 'inbox_taken')
      } finally {
        edge.close()
      }
    })
  }

  it('moves the inbox mark to a new hold when the account goes again before its inbox is bound', async () => {
    const edge = await startEdge()
    try {
      // An account of 1.3.0: the recovery key's identity made the inbox.
      const keyIdentity = newIdentity()
      const inbox = keyIdentity.inboxId
      const recovery = newKeys()
      const first = await claimName(edge, 'olena_k')
      assert.equal((await setRecovery(edge, first, recovery)).status, 200)
      assert.equal((await bindAs(edge, first, 'olena_k', inbox, keyIdentity, recovery)).status, 200)
      assert.equal((await deleteAccount(edge, first, 'olena_k')).status, 200)
      const phone = newKeys()
      assert.equal((await restoreNamed(edge, phone, recovery, 'olena_k')).status, 200)
      // Deleted again before the bind: the new hold keeps the mark, and the inbox stays the account's.
      assert.equal((await deleteAccount(edge, phone, 'olena_k')).status, 200)
      const other = await claimName(edge, 'vlad_t')
      assert.equal(await errorOf(await bindAs(edge, other, 'vlad_t', inbox, keyIdentity, null)), 'inbox_taken')
      const again = newKeys()
      assert.equal((await restoreNamed(edge, again, recovery, 'olena_k')).status, 200)
      // The recovery key's identity binds by its own address, as before; the mark goes with the binding.
      assert.equal((await bindAs(edge, again, 'olena_k', inbox, keyIdentity, recovery)).status, 200)
      // A hold without a mark (an account whose inbox was never bound): the recovery key binds only an inbox its own
      // identity made, as before.
      const bare = newKeys()
      const unbound = await claimName(edge, 'marta_s')
      assert.equal((await setRecovery(edge, unbound, bare)).status, 200)
      assert.equal((await deleteAccount(edge, unbound, 'marta_s')).status, 200)
      const marta = newKeys()
      assert.equal((await restoreNamed(edge, marta, bare, 'marta_s')).status, 200)
      const martaKey = newIdentity()
      assert.equal(
        await errorOf(await bindAs(edge, marta, 'marta_s', newIdentity().inboxId, martaKey, bare)),
        'inbox_not_yours',
      )
      assert.equal((await bindAs(edge, marta, 'marta_s', martaKey.inboxId, martaKey, bare)).status, 200)
      // An account without a recovery key leaves no mark: its inbox is free once it is gone.
      const plain = await person(edge, 'ivan_p')
      assert.equal((await deleteAccount(edge, plain.device, 'ivan_p')).status, 200)
      const next = await claimName(edge, 'petro_m')
      assert.equal(
        (await bindAs(edge, next, 'petro_m', plain.identity.inboxId, plain.identity, null)).status,
        200,
        'no recovery key, no mark',
      )
    } finally {
      edge.close()
    }
  })

  it('sweeps the offers that ran out', async () => {
    const edge = await startEdge()
    try {
      const owner = await person(edge, 'olena_k')
      await setRecovery(edge, owner.device, newKeys())
      const laptop = newKeys()
      const offered = await edge.post(
        '/devices/offer',
        await signed(
          edge,
          owner.device,
          (nonce) => SIGNED_MESSAGE.deviceOffer(laptop.hex, sha256('t'), 'a'.repeat(64), nonce),
          {
            device: laptop.hex,
            mac: 'a'.repeat(64),
            text: 't',
          },
        ),
      )
      assert.equal(offered.status, 200)
      assert.deepEqual((await json(await edge.cron())).offers, { removed: 0 })
      edge.clock.now += OFFER_TTL_MS + 1
      assert.deepEqual((await json(await edge.cron())).offers, { removed: 1 })
    } finally {
      edge.close()
    }
  })

  it('has none of this with DEVICES=off: the routes are not there and a key is its account', async () => {
    const edge = await startEdge({ devices: false })
    try {
      const owner = await person(edge, 'olena_k')
      assert.equal((await list(edge, owner.device)).status, 404)
      assert.equal((await setRecovery(edge, owner.device, newKeys())).status, 404)
      assert.equal((await readFindable(edge, owner.device)).status, 200)
    } finally {
      edge.close()
    }
  })

  it('forgets nothing when DEVICES goes off again: no revoked key comes back, the recovery key still binds', async () => {
    const on = await startEdge()
    const owner = await person(on, 'olena_k')
    const recovery = newKeys()
    const next = newKeys()
    const phone = newKeys()
    try {
      assert.equal((await setRecovery(on, owner.device, recovery, next)).status, 200)
      assert.equal((await restore(on, phone, recovery)).status, 200)
      assert.equal((await revoke(on, next, recovery, [subjectOf(phone)])).status, 200)
    } finally {
      on.close()
    }
    // The same registry after a redeploy with the switch off: the routes are gone, what they wrote holds.
    const off = await startEdge({ devices: false, stores: on.stores })
    try {
      assert.equal((await list(off, next)).status, 404)
      assert.equal(await errorOf(await readFindable(off, owner.device)), 'device_revoked', 'the old code')
      assert.equal(await errorOf(await readFindable(off, phone)), 'device_revoked', 'a revoked phone')
      assert.equal((await readFindable(off, next)).status, 200, 'the moved account acts through its new key')
      const inbox = newIdentity()
      const nonce = await nonceOf(off)
      const text = SIGNED_MESSAGE.inboxBind('olena_k', inbox.inboxId, nonce)
      const bound = await off.post('/inbox/bind', {
        identitySignature: signAsIdentity(inbox, text),
        inboxId: inbox.inboxId,
        nonce,
        publicKey: next.hex,
        signature: sign(next, text),
      })
      assert.equal(await errorOf(bound), 'recovery_key_needed')
    } finally {
      off.close()
    }
  })
})

describe('every route takes a device key to its account first', () => {
  it('computes a subject from a device key only where it lists, adds or revokes devices', () => {
    // A handler that took `keySubject(publicKey)` as the account would skip the step below for a revoked key.
    const counts = Object.fromEntries(
      readdirSync(new URL('../src/', import.meta.url))
        .filter((file) => file.endsWith('.ts'))
        .map((file): [string, number] => [
          file,
          readFileSync(new URL(`../src/${file}`, import.meta.url), 'utf8').match(/\bkeySubject\(/g)?.length ?? 0,
        ])
        .filter(([, count]) => count > 0),
    )
    // auth.ts defines it; app.ts calls it once, in `deviceAccount`; device-routes.ts names devices with it.
    assert.deepEqual(Object.keys(counts).sort(), ['app.ts', 'auth.ts', 'device-routes.ts', 'notification-routes.ts'])
    assert.equal(counts['app.ts'], 1)
    assert.equal(counts['notification-routes.ts'], 1)
  })

  /** Routes whose handlers read a key that is not a device key. */
  const NOT_DEVICE_KEYS: Record<string, string> = {
    '/reservations': 'the Name Key of a reservation made on the site',
    '/reservations/backup-key': "a reservation's backup Name Key",
    '/reservations/passkey/challenge': 'names the device a transfer will go to; the transfer itself checks that key',
  }

  it('answers 401 device_revoked to a revoked key on every route that reads a device key', async () => {
    const edge = await startEdge({ notifications: testRelay() })
    try {
      const owner = await person(edge, 'olena_k')
      const peer = await person(edge, 'marta_s')
      const recovery = newKeys()
      const gone = newKeys()
      await setRecovery(edge, owner.device, recovery, gone)
      // `owner.device` is now the old key of a moved account: revoked.
      const key = owner.device
      const wallet = newKeys()
      const report = JSON.stringify({
        v: 1,
        inboxId: peer.identity.inboxId,
        conversationId: 'a'.repeat(32),
        reason: 'spam',
        messages: [
          { id: 'b'.repeat(64), sentAt: new Date(START - 60_000).toISOString(), author: 'reported', text: 'hi' },
        ],
      })
      const bodies: Record<string, () => Promise<unknown>> = {
        '/names': () => signed(edge, key, (n) => SIGNED_MESSAGE.nameClaim('fresh_name', n), { handle: 'fresh_name' }),
        '/names/wallet': () =>
          signed(edge, key, (n) => SIGNED_MESSAGE.walletCheck('marta_s', wallet.address, n), {
            address: wallet.address,
            handle: 'marta_s',
          }),
        '/names/inbox': () =>
          signed(edge, key, (n) => SIGNED_MESSAGE.inboxCheck('marta_s', peer.identity.inboxId, n), {
            handle: 'marta_s',
            inboxId: peer.identity.inboxId,
          }),
        '/names/findable': () => signed(edge, key, (n) => SIGNED_MESSAGE.findable('read', n)),
        '/names/find': () => signed(edge, key, (n) => SIGNED_MESSAGE.nameFind('marta_s', n), { handle: 'marta_s' }),
        '/wallet/bind': async () => {
          const challenge = (await json(await edge.post('/wallet/challenge', {}))) as WalletChallenge
          const message = signInMessageText(challenge, wallet.address)
          return {
            publicKey: key.hex,
            signature: sign(key, SIGNED_MESSAGE.walletBind(wallet.address, challenge.nonce)),
            wallet: {
              address: wallet.address,
              message: Buffer.from(message, 'utf8').toString('base64'),
              signature: signWith(wallet, message).toString('base64'),
            },
          }
        },
        '/inbox/bind': async () => {
          const nonce = await nonceOf(edge)
          const text = SIGNED_MESSAGE.inboxBind('olena_k', owner.identity.inboxId, nonce)
          return {
            identitySignature: signAsIdentity(owner.identity, text),
            inboxId: owner.identity.inboxId,
            nonce,
            publicKey: key.hex,
            signature: sign(key, text),
          }
        },
        '/wallet/unbind': () => signed(edge, key, SIGNED_MESSAGE.walletUnbind),
        '/wallet/seeker-badge': () => signed(edge, key, (n) => SIGNED_MESSAGE.seekerBadge(false, n), { show: false }),
        '/account/delete': () =>
          signed(edge, key, (n) => SIGNED_MESSAGE.accountDelete('olena_k', n), { handle: 'olena_k' }),
        '/reports': () =>
          signed(edge, key, (n) => SIGNED_MESSAGE.report(peer.identity.inboxId, sha256(report), n), { report }),
        '/feedback': () => signed(edge, key, (n) => SIGNED_MESSAGE.feedback(sha256('{}'), n), { feedback: '{}' }),
        '/auth/messaging-token': () => signed(edge, key, SIGNED_MESSAGE.messagingToken),
        '/reservations/transfer': async () => ({
          device: await signed(edge, key, transferMessage),
          proof: { kind: 'code', code: 'ABCD-EFGH' },
        }),
        '/seeker/challenge': async () => ({ for: { kind: 'device', publicKey: key.hex }, handle: 'olena_k' }),
        '/account/recovery': async () => {
          const nonce = await nonceOf(edge)
          const fresh = newKeys()
          const text = SIGNED_MESSAGE.recoverySet(fresh.hex, null, nonce)
          return {
            nonce,
            publicKey: key.hex,
            recoveryKey: fresh.hex,
            recoverySignature: sign(fresh, text),
            signature: sign(key, text),
          }
        },
        '/account/restore': async () => {
          const nonce = await nonceOf(edge)
          const text = SIGNED_MESSAGE.accountRestore(recovery.hex, null, nonce)
          return {
            nonce,
            publicKey: key.hex,
            recoveryKey: recovery.hex,
            recoverySignature: sign(recovery, text),
            signature: sign(key, text),
          }
        },
        '/devices/offer': () =>
          signed(edge, key, (n) => SIGNED_MESSAGE.deviceOfferRead(gone.hex, n), { device: gone.hex }),
        '/devices/approve': () => signed(edge, key, (n) => SIGNED_MESSAGE.deviceApprove(null, n)),
        '/devices/revoke': async () => {
          const nonce = await nonceOf(edge)
          const subjects = [keySubject(Buffer.from(gone.hex, 'hex'))]
          const text = SIGNED_MESSAGE.devicesRevoke(subjects, nonce)
          return {
            devices: subjects,
            nonce,
            publicKey: key.hex,
            recoveryKey: recovery.hex,
            recoverySignature: sign(recovery, text),
            signature: sign(key, text),
          }
        },
        '/devices/leave': () => signed(edge, key, SIGNED_MESSAGE.deviceLeave),
        '/devices': () => signed(edge, key, SIGNED_MESSAGE.devicesList),
        '/devices/notifications': () =>
          signed(edge, key, (n) => SIGNED_MESSAGE.notifications('config', '', n), { action: 'config' }),
      }
      const readsKey = /\b(signedKey|deviceAccount|parsePublicKey|seekerBinding)\(/
      const live = edge.app.routes.filter((route) => readsKey.test(route.handler.toString()))
      const unlisted = live
        .map((route) => route.name)
        .filter((name) => bodies[name] === undefined && NOT_DEVICE_KEYS[name] === undefined)
      assert.deepEqual(unlisted, [], 'every route that reads a key is in this test')
      const liveNames = new Set(edge.app.routes.map((route) => route.name))
      for (const [name, body] of Object.entries(bodies)) {
        assert.ok(liveNames.has(name), `${name} is a live route`)
        const answer = await edge.post(name, await body())
        assert.equal(answer.status, 401, `${name}: ${answer.status}`)
        assert.equal(await errorOf(answer), 'device_revoked', name)
      }
      // The account itself is untouched: the next key still acts for it.
      assert.equal((await readFindable(edge, gone)).status, 200)
    } finally {
      edge.close()
    }
  })
})

function testRelay(sent: unknown[] = []): NonNullable<EdgeDeps['notifications']> {
  let record: { owner: string; route: string; key: Buffer; token: string } | null = null
  const seen = new Set<string>()
  return {
    client: { project: 'test', appId: 'android', sender: 'device', key: 'test-client' },
    send: async (value) => {
      sent.push(value)
    },
    store: {
      put: async (owner, route, key, token) => {
        record = { owner, route, key, token }
        return true
      },
      drop: async (owner) => {
        if (record?.owner === owner) record = null
      },
      sweep: async () => 0,
      release: async (digest) => void seen.delete(digest),
      forget: async (route, token) => {
        if (record?.route === route && record.token === token) record = null
      },
      verificationKey: async (route) => (record?.route === route ? record.key : null),
      claim: async (route, key, digest) => {
        if (seen.has(digest) || !record || record.route !== route || !record.key.equals(key)) return null
        seen.add(digest)
        return record.token
      },
    },
  }
}

describe('device registration and signed wake deliveries over HTTP', () => {
  it('signs the exact installation and route, sends no chat data and forgets a disabled phone', async () => {
    const sent: unknown[] = [],
      logs: string[] = []
    const edge = await startEdge({ notifications: testRelay(sent), logger: (line) => logs.push(line) })
    try {
      const { device } = await person(edge, 'marta_k')
      await setRecovery(edge, device, newKeys())
      const path = '/devices/notifications'
      const config = await edge.post(
        path,
        await signed(edge, device, (n) => SIGNED_MESSAGE.notifications('config', '', n), { action: 'config' }),
      )
      assert.equal(config.status, 200)
      assert.match(config.headers.get('cache-control') ?? '', /no-store/)
      assert.deepEqual(Object.keys(await json(config)), ['client'])
      const key = randomBytes(32),
        route = randomBytes(32).toString('hex'),
        token = randomBytes(48).toString('hex')
      const fields = { action: 'enable', key: key.toString('hex'), route, token }
      const digest = sha256([route, fields.key, token].join('\n'))
      const body = await signed(edge, device, (n) => SIGNED_MESSAGE.notifications('enable', digest, n), fields)
      assert.notEqual((await edge.post(path, { ...body, token: token + 'x' })).status, 200)
      assert.equal((await edge.post(path, body)).status, 200)
      assert.equal((await edge.post(path, body)).status, 409)
      const raw = '{ "topic": "synthetic-inbox", "sequence_id": 11 }'
      const call = (id: string, data = raw) => {
        const time = String(Math.floor(edge.clock.now / 1000))
        const mac = createHmac('sha256', key).update([id, time, raw].join('.')).digest('base64')
        return fetch(edge.base + '/notifications/wake/' + route, {
          method: 'POST',
          body: data,
          headers: {
            'content-type': 'application/json',
            'webhook-id': id,
            'webhook-timestamp': time,
            'webhook-signature': 'v1,' + mac,
          },
        })
      }
      await call('bad', raw + ' ')
      assert.equal(sent.length, 0)
      assert.deepEqual(
        (await Promise.all([call('first'), call('first')])).map((answer) => answer.status),
        [200, 200],
      )
      assert.deepEqual(sent, [
        { message: { token, data: {}, android: { priority: 'HIGH', collapse_key: 'inbox', ttl: '60s' } } },
      ])
      const off = await signed(edge, device, (n) => SIGNED_MESSAGE.notifications('disable', '', n), {
        action: 'disable',
      })
      assert.equal((await edge.post(path, off)).status, 200)
      // The messaging server deletes the registration of a route Edge no longer keeps.
      assert.equal((await call('again')).status, 410)
      assert.equal(sent.length, 1)
      for (const forbidden of [token, route, fields.key, 'synthetic-inbox', 'sequence_id'])
        assert.equal(logs.join(' ').includes(forbidden), false)
    } finally {
      edge.close()
    }
  })
  it('reads the action from the signed text for 1.3.0 (10), which does not name it', async () => {
    const edge = await startEdge({ notifications: testRelay() })
    try {
      const { device } = await person(edge, 'marta_k')
      await setRecovery(edge, device, newKeys())
      const path = '/devices/notifications'
      const ask = async (action: 'config' | 'enable' | 'disable', payload = '', fields = {}) =>
        edge.post(path, await signed(edge, device, (n) => SIGNED_MESSAGE.notifications(action, payload, n), fields))
      const config = await ask('config')
      assert.equal(config.status, 200)
      assert.deepEqual(Object.keys(await json(config)), ['client'])
      const fields = {
        key: randomBytes(32).toString('hex'),
        route: randomBytes(32).toString('hex'),
        token: randomBytes(48).toString('hex'),
      }
      const digest = sha256([fields.route, fields.key, fields.token].join('\n'))
      const wake = async () => (await edge.post(`/notifications/wake/${fields.route}`, {})).status
      assert.equal(await wake(), 410)
      assert.equal((await ask('enable', digest, fields)).status, 200)
      assert.equal(await wake(), 200)
      // Only the signed action counts: another text, or a text of nobody, changes nothing.
      const other = await ask('enable', digest, { ...fields, token: fields.token + 'x' })
      const body = await signed(edge, device, (n) => SIGNED_MESSAGE.notifications('disable', '', n))
      const forged = await edge.post(path, { ...body, signature: '0'.repeat(128) })
      assert.deepEqual([other.status, forged.status], [401, 401])
      assert.equal(await wake(), 200)
      assert.equal((await ask('disable')).status, 200)
      assert.equal(await wake(), 410)
    } finally {
      edge.close()
    }
  })
  it('publishes no route at all until enabled', async () => {
    const edge = await startEdge()
    try {
      assert.equal((await edge.post('/devices/notifications', {})).status, 404)
    } finally {
      edge.close()
    }
  })
})
