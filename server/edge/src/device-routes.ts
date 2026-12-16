// Devices and the recovery key over HTTP (src/devices.ts), only with `DEVICES=on`. Every route is signed
// by a device key over a fresh challenge it spends, and takes that key to its account first; the recovery
// key (its Ed25519 key for Edge) signs the same text where the action needs it:
//
//   POST /account/recovery   set the first recovery key (the move from an old code revokes the signing key),
//                            or replace it: device key + recovery key (+ the next device key, or the old
//                            recovery key)
//   POST /account/restore    a new device joins the account its recovery key holds: new device key + recovery key;
//                            after a deletion, the same key takes the @name back from its hold
//   POST /devices/offer      a device of the account leaves the new device of a QR the text to sign for the
//                            inbox, with its HMAC on the QR's secret; without the text, it reads the answer
//   POST /devices/approve    the new device reads its offer, or answers it with its identity signature: the
//                            answer adds it to the account
//   POST /devices/revoke     device key + recovery key: the account's devices, by subject
//   POST /devices/leave      the signing device leaves its account
//   POST /devices            the account's devices: subjects, how and when added, when revoked; no names

import { createHash } from 'node:crypto'

import type { AccountStore } from './accounts.ts'
import { checkSignature, keySubject, recoverySubject, SIGNED_MESSAGE } from './auth.ts'
import { MAX_ACTIVE_DEVICES, type AddDeviceResult, type DeviceStore } from './devices.ts'
import { HttpError, readJsonBody, sendJson } from './http.ts'
import type { InboxStore } from './inboxes.ts'
import { onlyFields } from './name-lookup.ts'
import { parseHandle, type NameStore } from './names.ts'
import type { Route } from './route.ts'
import { signerAddress } from './xmtp-identity.ts'

interface SignedBody {
  publicKey?: unknown
  nonce?: unknown
  signature?: unknown
}

export interface DeviceRouteDeps {
  /** The return from a hold: the name, the recovery key and the inbox mark in one step (src/accounts.ts). */
  accounts: Pick<AccountStore, 'restore'>
  devices: DeviceStore
  names: NameStore
  inboxes: InboxStore
  signedKey: (body: SignedBody, message: (nonce: string) => string) => { publicKey: Buffer; hex: string; nonce: string }
  spendChallenge: (nonce: string) => Promise<void>
  deviceAccount: (publicKey: Buffer) => Promise<string>
}

/** The longest text a device may offer for the new device to sign: the messaging network's own is shorter. */
export const OFFER_TEXT_MAX = 2048

const SIGNED = ['publicKey', 'nonce', 'signature'] as const
const HEX_KEY = /^[0-9a-f]{64}$/
const SIGNATURE = /^[0-9a-f]{128}$/
const SUBJECT = /^k1_[A-Za-z0-9_-]{32}$/

/** An Ed25519 key in field `field` (64 lowercase hex characters). */
function keyField(value: unknown, field: string): Buffer {
  if (typeof value !== 'string' || !HEX_KEY.test(value)) {
    throw new HttpError(400, `invalid_${snake(field)}`, `${field}: Ed25519 key, 64 lowercase hex characters`)
  }
  return Buffer.from(value, 'hex')
}

/** Throws unless the key in `key` signed `text` with the signature in `signature`. */
function signedBy(key: Buffer, text: string, signature: unknown, field: string): void {
  if (typeof signature !== 'string' || !SIGNATURE.test(signature)) {
    throw new HttpError(400, `invalid_${snake(field)}`, `${field}: Ed25519 signature, 128 lowercase hex characters`)
  }
  checkSignature(key, text, signature)
}

/**
 * The recovery key's proof beside a device's: `recoveryKey` and its `recoverySignature` over the same `text`.
 * The recovery key's subject (`r1_…`), or null when the body carries neither field.
 */
export function recoveryProof(
  fields: { recoveryKey?: unknown; recoverySignature?: unknown },
  text: string,
): string | null {
  if (fields.recoveryKey === undefined && fields.recoverySignature === undefined) return null
  const key = keyField(fields.recoveryKey, 'recoveryKey')
  signedBy(key, text, fields.recoverySignature, 'recoverySignature')
  return recoverySubject(key)
}

/** A nested `{ publicKey, signature }` in field `field`. */
function keyAndSignature(value: unknown, field: string): { key: Buffer; signature: unknown } {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new HttpError(400, `invalid_${snake(field)}`, `${field}: { publicKey, signature }`)
  }
  const fields = onlyFields(value, ['publicKey', 'signature'])
  return { key: keyField(fields.publicKey, `${field}.publicKey`), signature: fields.signature }
}

function snake(field: string): string {
  return field.replace(/\.publicKey$/, '').replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`)
}

const sha256 = (text: string) => createHash('sha256').update(text, 'utf8').digest('hex')

function addRefused(result: Exclude<AddDeviceResult, 'added' | 'already'>): never {
  switch (result) {
    case 'revoked':
      throw new HttpError(401, 'device_revoked', 'this device was signed out of its account; sign in again')
    case 'elsewhere':
      throw new HttpError(409, 'key_listed', 'this device key belongs to an account already')
    case 'too_many':
      throw new HttpError(409, 'too_many_devices', `a QR adds devices up to ${MAX_ACTIVE_DEVICES}; revoke one first`)
  }
}

export function deviceRoutes(deps: DeviceRouteDeps): Route[] {
  const { accounts, devices, names, inboxes, signedKey, spendChallenge, deviceAccount } = deps

  /** The account of the signing key, which must hold a @name. */
  async function namedAccount(publicKey: Buffer): Promise<string> {
    const account = await deviceAccount(publicKey)
    if ((await names.nameOf(account)) === null) throw new HttpError(403, 'no_name', 'claim a @name first')
    return account
  }

  /**
   * Whether the account of the key `device` has the recovery key `recovery` already: with `next` active in
   * it, for a move; with `device` itself still active, for a plain set.
   */
  async function alreadySet(device: string, recovery: string, next: string | null): Promise<boolean> {
    if ((await devices.recoveryOf(device)) !== recovery) return false
    const found = await devices.accountOf(next ?? device)
    return found.status === 'active' && found.account === device
  }

  /** The account's recovery key must be `recoveryKey`. */
  async function requireRecovery(account: string, recoveryKey: Buffer): Promise<void> {
    const recovery = await devices.recoveryOf(account)
    if (recovery === null) throw new HttpError(409, 'no_recovery_key', 'set a recovery key first')
    if (recovery !== recoverySubject(recoveryKey)) {
      throw new HttpError(403, 'not_your_recovery_key', 'this is not the recovery key of this account')
    }
  }

  return [
    {
      method: 'POST',
      name: '/account/recovery',
      pattern: /^\/account\/recovery$/,
      handler: async ({ req, res, url }) => {
        if (url.search !== '') throw new HttpError(400, 'query_not_allowed', 'send the fields in the JSON body')
        const fields = onlyFields(await readJsonBody(req, 2048), [
          ...SIGNED,
          'recoveryKey',
          'recoverySignature',
          'next',
          'replaces',
        ])
        const recoveryKey = keyField(fields.recoveryKey, 'recoveryKey')
        const recoveryHex = recoveryKey.toString('hex')
        if (fields.replaces !== undefined) {
          if (fields.next !== undefined) throw new HttpError(400, 'invalid_body', 'next or replaces, not both')
          const replaces = keyAndSignature(fields.replaces, 'replaces')
          let text = ''
          const { publicKey, nonce } = signedKey(fields, (challenge) => {
            text = SIGNED_MESSAGE.recoveryReplace(recoveryHex, replaces.key.toString('hex'), challenge)
            return text
          })
          signedBy(recoveryKey, text, fields.recoverySignature, 'recoverySignature')
          signedBy(replaces.key, text, replaces.signature, 'replaces.signature')
          const account = await namedAccount(publicKey)
          await spendChallenge(nonce)
          const result = await devices.replaceRecovery(
            account,
            recoverySubject(replaces.key),
            recoverySubject(recoveryKey),
          )
          if (result === 'not_yours') {
            throw new HttpError(403, 'not_your_recovery_key', 'this is not the recovery key of this account')
          }
          if (result === 'taken') throw new HttpError(409, 'recovery_key_taken', 'make a new recovery key')
          return sendJson(res, 200, { replaced: true })
        }
        const next = fields.next === undefined ? null : keyAndSignature(fields.next, 'next')
        let text = ''
        const { publicKey, nonce } = signedKey(fields, (challenge) => {
          text = SIGNED_MESSAGE.recoverySet(recoveryHex, next ? next.key.toString('hex') : null, challenge)
          return text
        })
        signedBy(recoveryKey, text, fields.recoverySignature, 'recoverySignature')
        if (next) signedBy(next.key, text, next.signature, 'next.signature')
        const device = keySubject(publicKey)
        const nextSubject = next ? keySubject(next.key) : null
        // Asked again after a lost answer, with every key signing again: the state asked for is there
        // already. A move revoked the key that asks, so this comes before the step to its account.
        if (await alreadySet(device, recoverySubject(recoveryKey), nextSubject)) {
          await spendChallenge(nonce)
          return sendJson(res, 200, { set: true, moved: nextSubject !== null })
        }
        const account = await namedAccount(publicKey)
        // A device listed in an account already acts for one that has its recovery key.
        if (account !== device)
          throw new HttpError(409, 'recovery_exists', 'this account has a recovery key; replace it')
        if (nextSubject !== null && (await names.nameOf(nextSubject)) !== null) {
          throw new HttpError(409, 'key_has_name', 'the next device key holds a @name of its own')
        }
        await spendChallenge(nonce)
        const result = await devices.setRecovery({
          account,
          recovery: recoverySubject(recoveryKey),
          device,
          next: nextSubject,
        })
        switch (result) {
          case 'set':
            return sendJson(res, 200, { set: true, moved: nextSubject !== null })
          case 'exists':
            throw new HttpError(409, 'recovery_exists', 'this account has a recovery key; replace it')
          case 'taken':
            throw new HttpError(409, 'recovery_key_taken', 'make a new recovery key')
          case 'next_taken':
            throw new HttpError(409, 'key_listed', 'the next device key belongs to an account already')
        }
      },
    },
    {
      method: 'POST',
      name: '/account/restore',
      pattern: /^\/account\/restore$/,
      handler: async ({ req, res, url }) => {
        if (url.search !== '') throw new HttpError(400, 'query_not_allowed', 'send the fields in the JSON body')
        const fields = onlyFields(await readJsonBody(req, 1024), [
          ...SIGNED,
          'recoveryKey',
          'recoverySignature',
          'handle',
        ])
        const recoveryKey = keyField(fields.recoveryKey, 'recoveryKey')
        const handle = fields.handle === undefined ? null : parseHandle(fields.handle)
        let text = ''
        const { publicKey, nonce } = signedKey(fields, (challenge) => {
          text = SIGNED_MESSAGE.accountRestore(recoveryKey.toString('hex'), handle, challenge)
          return text
        })
        signedBy(recoveryKey, text, fields.recoverySignature, 'recoverySignature')
        const device = keySubject(publicKey)
        const own = await deviceAccount(publicKey)
        const recovery = recoverySubject(recoveryKey)
        const account = await devices.accountByRecovery(recovery)
        if (own !== device && own !== account) {
          throw new HttpError(409, 'key_listed', 'this device key belongs to another account')
        }
        // A device that holds the account this key restores asks again after a break (its name came back from the
        // hold on the first call, the inbox binding did not): the same answer, not a name of its own.
        if (own === device && own !== account && (await names.nameOf(device)) !== null) {
          throw new HttpError(409, 'key_has_name', 'this device key holds a @name of its own')
        }
        if (account === null) {
          // The account was deleted while it had this recovery key: its @name waits in the hold, and the
          // hold keeps only the name's folded form, so the person names it.
          if (!(await names.heldFor(recovery)))
            throw new HttpError(404, 'no_account', 'no account has this recovery key')
          if (handle === null) {
            throw new HttpError(409, 'handle_needed', 'this recovery key keeps a @name in a hold; send the @name')
          }
          await spendChallenge(nonce)
          // The device starts the account again, with the same recovery key and the mark of the inbox the hold
          // kept, all in one step; the phone binds that inbox anew with the recovery key (src/app.ts, /inbox/bind).
          if ((await accounts.restore(handle, device, recovery)) === 'not_held') {
            throw new HttpError(409, 'not_held', 'this recovery key keeps another @name')
          }
          return sendJson(res, 200, { handle, inboxId: null })
        }
        await spendChallenge(nonce)
        const added = own === account ? 'already' : await devices.addDevice(account, device)
        if (added !== 'added' && added !== 'already') addRefused(added)
        sendJson(res, 200, {
          handle: await names.nameOf(account),
          inboxId: (await inboxes.get(account))?.inboxId ?? null,
        })
      },
    },
    {
      method: 'POST',
      name: '/devices/offer',
      pattern: /^\/devices\/offer$/,
      handler: async ({ req, res, url }) => {
        if (url.search !== '') throw new HttpError(400, 'query_not_allowed', 'send the fields in the JSON body')
        const fields = onlyFields(await readJsonBody(req, OFFER_TEXT_MAX * 2 + 1024), [
          ...SIGNED,
          'device',
          'text',
          'mac',
        ])
        const deviceKey = keyField(fields.device, 'device')
        const deviceHex = deviceKey.toString('hex')
        const reading = fields.text === undefined && fields.mac === undefined
        let offer: { text: string; mac: string } | null = null
        if (!reading) {
          const { text, mac } = fields
          if (typeof text !== 'string' || text.length === 0 || text.length > OFFER_TEXT_MAX) {
            throw new HttpError(400, 'invalid_text', `text: the text to sign, at most ${OFFER_TEXT_MAX} characters`)
          }
          if (typeof mac !== 'string' || !HEX_KEY.test(mac)) {
            throw new HttpError(400, 'invalid_mac', 'mac: HMAC-SHA256 of the text, 64 lowercase hex characters')
          }
          offer = { text, mac }
        }
        const { publicKey, nonce } = signedKey(fields, (challenge) =>
          offer
            ? SIGNED_MESSAGE.deviceOffer(deviceHex, sha256(offer.text), offer.mac, challenge)
            : SIGNED_MESSAGE.deviceOfferRead(deviceHex, challenge),
        )
        const account = await namedAccount(publicKey)
        await spendChallenge(nonce)
        const target = keySubject(deviceKey)
        if (offer === null) {
          const standing = await devices.offerFor(target)
          if (!standing || standing.account !== account) throw new HttpError(404, 'no_offer', 'no offer stands for it')
          return sendJson(res, 200, { identitySignature: standing.identitySignature })
        }
        switch (await devices.putOffer(account, target, offer)) {
          case 'stored':
            return sendJson(res, 200, { offered: true })
          case 'no_recovery':
            throw new HttpError(409, 'no_recovery_key', 'set a recovery key first')
          case 'listed':
            throw new HttpError(409, 'key_listed', 'this device key belongs to an account already')
          case 'busy':
            throw new HttpError(409, 'offer_busy', 'another offer stands for this device')
          case 'too_many':
            throw new HttpError(429, 'too_many_offers', 'too many offers at once; wait two minutes')
        }
      },
    },
    {
      method: 'POST',
      name: '/devices/approve',
      pattern: /^\/devices\/approve$/,
      handler: async ({ req, res, url }) => {
        if (url.search !== '') throw new HttpError(400, 'query_not_allowed', 'send the fields in the JSON body')
        const fields = onlyFields(await readJsonBody(req, 1024), [...SIGNED, 'identitySignature'])
        const answer = fields.identitySignature
        if (answer !== undefined && (typeof answer !== 'string' || !/^[0-9a-f]{130}$/.test(answer))) {
          throw new HttpError(400, 'invalid_identity_signature', 'identitySignature: 130 lowercase hex characters')
        }
        const { publicKey, nonce } = signedKey(fields, (challenge) =>
          SIGNED_MESSAGE.deviceApprove(answer === undefined ? null : sha256(answer), challenge),
        )
        const device = keySubject(publicKey)
        const own = await deviceAccount(publicKey)
        await spendChallenge(nonce)
        const offer = await devices.offerFor(device)
        if (!offer) throw new HttpError(404, 'no_offer', 'no offer stands for this device')
        if (answer === undefined) return sendJson(res, 200, { text: offer.text, mac: offer.mac })
        if (own !== device && own !== offer.account) {
          throw new HttpError(409, 'key_listed', 'this device key belongs to another account')
        }
        if (own === device && (await names.nameOf(device)) !== null) {
          throw new HttpError(409, 'key_has_name', 'this device key holds a @name of its own')
        }
        // The signature must at least be one: the device that made the offer checks it is the new device's.
        signerAddress(offer.text, answer)
        const result = await devices.answerOffer(device, answer)
        if (result.status === 'expired') throw new HttpError(404, 'no_offer', 'no offer stands for this device')
        if (result.status !== 'added' && result.status !== 'already') addRefused(result.status)
        sendJson(res, 200, {
          handle: await names.nameOf(offer.account),
          inboxId: (await inboxes.get(offer.account))?.inboxId ?? null,
        })
      },
    },
    {
      method: 'POST',
      name: '/devices/revoke',
      pattern: /^\/devices\/revoke$/,
      handler: async ({ req, res, url }) => {
        if (url.search !== '') throw new HttpError(400, 'query_not_allowed', 'send the fields in the JSON body')
        const fields = onlyFields(await readJsonBody(req, 4096), [
          ...SIGNED,
          'devices',
          'recoveryKey',
          'recoverySignature',
        ])
        const list = fields.devices
        if (
          !Array.isArray(list) ||
          list.length === 0 ||
          list.length > MAX_ACTIVE_DEVICES ||
          list.some((item) => typeof item !== 'string' || !SUBJECT.test(item)) ||
          new Set(list).size !== list.length
        ) {
          throw new HttpError(400, 'invalid_devices', `devices: 1 to ${MAX_ACTIVE_DEVICES} different device subjects`)
        }
        const subjects = list as string[]
        const recoveryKey = keyField(fields.recoveryKey, 'recoveryKey')
        let text = ''
        const { publicKey, nonce } = signedKey(fields, (challenge) => {
          text = SIGNED_MESSAGE.devicesRevoke(subjects, challenge)
          return text
        })
        signedBy(recoveryKey, text, fields.recoverySignature, 'recoverySignature')
        const account = await deviceAccount(publicKey)
        await requireRecovery(account, recoveryKey)
        await spendChallenge(nonce)
        // A revoked device's notifications stop with it once they exist (the push subscription goes too).
        sendJson(res, 200, { revoked: await devices.revoke(account, subjects) })
      },
    },
    {
      method: 'POST',
      name: '/devices/leave',
      pattern: /^\/devices\/leave$/,
      handler: async ({ req, res, url }) => {
        if (url.search !== '') throw new HttpError(400, 'query_not_allowed', 'send the fields in the JSON body')
        const fields = onlyFields(await readJsonBody(req, 512), SIGNED)
        const { publicKey, nonce } = signedKey(fields, SIGNED_MESSAGE.deviceLeave)
        const account = await deviceAccount(publicKey)
        await spendChallenge(nonce)
        // Without a recovery key the key is the account: nothing to write, the phone wipes the key itself.
        const left = await devices.revoke(account, [keySubject(publicKey)])
        sendJson(res, 200, { left: left.length > 0 })
      },
    },
    {
      method: 'POST',
      name: '/devices',
      pattern: /^\/devices$/,
      handler: async ({ req, res, url }) => {
        if (url.search !== '') throw new HttpError(400, 'query_not_allowed', 'send the fields in the JSON body')
        const fields = onlyFields(await readJsonBody(req, 512), SIGNED)
        const { publicKey, nonce } = signedKey(fields, SIGNED_MESSAGE.devicesList)
        const account = await namedAccount(publicKey)
        await spendChallenge(nonce)
        const self = keySubject(publicKey)
        sendJson(res, 200, {
          recovery: (await devices.recoveryOf(account)) !== null,
          devices: (await devices.list(account)).map((device) => ({ ...device, self: device.subject === self })),
        })
      },
    },
  ]
}
