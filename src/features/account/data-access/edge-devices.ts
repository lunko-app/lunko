import { sha256 } from '@noble/hashes/sha2.js'

import { type DeviceKey, loadDeviceKey } from '@/features/account/data-access/device-key'
import { callEdge, refused, routeMissing } from '@/features/account/data-access/edge-account'
import { toHex } from '@/features/account/util/ed25519'
import type { RecoveryEdgeKey } from '@/features/account/util/recovery-keys'
import { SIGNED_MESSAGE } from '@/features/account/util/signed-messages'

// Devices and the recovery key on Lunko Edge (server/edge/README.md, «Devices and the recovery key»).
// Every call is signed by a device key over a fresh challenge; the recovery key's Edge key signs the same
// text where only the person may act. Edge never sees the recovery code, only that key's public key, and
// keeps a hash of it. An Edge where devices are off has none of these routes: the calls answer
// `unsupported` and the app keeps to what it did before.

/** Edge has no devices yet: the routes answer 404 until the registry turns them on. */
export class DevicesUnsupportedError extends Error {
  constructor() {
    super('Lunko Edge has no devices yet')
    this.name = 'DevicesUnsupportedError'
  }
}

async function freshNonce(): Promise<string> {
  const challenge = await callEdge('/auth/challenge', { method: 'POST' })
  const nonce = challenge.body.nonce
  if (challenge.status !== 200 || typeof nonce !== 'string') throw refused(challenge)
  return nonce
}

const sha256Hex = (text: string) => toHex(sha256(new TextEncoder().encode(text)))

/** A signed call: the device's proof over `message(nonce)`, the fields, and a 404 read as "no devices yet". */
export async function signedCall(
  path: string,
  device: DeviceKey,
  message: (nonce: string) => string,
  fields: (text: string) => Record<string, unknown> = () => ({}),
) {
  const nonce = await freshNonce()
  const text = message(nonce)
  const answer = await callEdge(path, {
    body: { ...fields(text), nonce, publicKey: device.publicKeyHex, signature: await device.sign(text) },
    method: 'POST',
  })
  if (routeMissing(answer)) throw new DevicesUnsupportedError()
  return answer
}

function recoveryProof(recovery: RecoveryEdgeKey) {
  return (text: string) => ({ recoveryKey: recovery.publicKeyHex, recoverySignature: recovery.sign(text) })
}

/**
 * Sets the account's recovery key. With `next`, the move from a code of 1.1.1–1.2.0: `next` signs too, Edge
 * revokes `device` (the key of the old code) and `next` acts for the account from then on. Asked again
 * after a lost answer, with the same keys, Edge answers the same.
 */
export async function setRecoveryOnEdge(
  recovery: RecoveryEdgeKey,
  options: { device?: DeviceKey; next?: DeviceKey } = {},
): Promise<{ moved: boolean }> {
  const device = options.device ?? (await loadDeviceKey())
  const next = options.next ?? null
  const nonce = await freshNonce()
  const text = SIGNED_MESSAGE.recoverySet(recovery.publicKeyHex, next?.publicKeyHex ?? null, nonce)
  const answer = await callEdge('/account/recovery', {
    body: {
      ...recoveryProof(recovery)(text),
      ...(next ? { next: { publicKey: next.publicKeyHex, signature: await next.sign(text) } } : {}),
      nonce,
      publicKey: device.publicKeyHex,
      signature: await device.sign(text),
    },
    method: 'POST',
  })
  if (routeMissing(answer)) throw new DevicesUnsupportedError()
  if (answer.status !== 200 || answer.body.set !== true) throw refused(answer)
  return { moved: answer.body.moved === true }
}

/** Replaces the recovery key `from` with `to`: the device key and both recovery keys sign. */
export async function replaceRecoveryOnEdge(
  from: RecoveryEdgeKey,
  to: RecoveryEdgeKey,
  device?: DeviceKey,
): Promise<void> {
  const answer = await signedCall(
    '/account/recovery',
    device ?? (await loadDeviceKey()),
    (nonce) => SIGNED_MESSAGE.recoveryReplace(to.publicKeyHex, from.publicKeyHex, nonce),
    (text) => ({
      ...recoveryProof(to)(text),
      replaces: { publicKey: from.publicKeyHex, signature: from.sign(text) },
    }),
  )
  if (answer.status !== 200 || answer.body.replaced !== true) throw refused(answer)
}

export type EdgeRestore =
  /** The device joined the account; `inboxId` is null when the account starts again after a deletion. */
  | { status: 'restored'; handle: string; inboxId: string | null }
  /** The account was deleted and its @name waits in the hold: the person names it, then the call repeats. */
  | { status: 'handle_needed' }
  /** No account holds this recovery key. */
  | { status: 'no_account' }
  /** The @name the person named is not the one this key holds in the hold. */
  | { status: 'not_held' }

/**
 * A new device joins the account its recovery key holds. `handle` only after Edge answered `handle_needed`:
 * the hold keeps only the name's folded form, so the person names it. Asked again, Edge answers the same.
 */
export async function restoreOnEdge(
  recovery: RecoveryEdgeKey,
  device: DeviceKey,
  handle: string | null = null,
): Promise<EdgeRestore> {
  const answer = await signedCall(
    '/account/restore',
    device,
    (nonce) => SIGNED_MESSAGE.accountRestore(recovery.publicKeyHex, handle, nonce),
    (text) => ({ ...recoveryProof(recovery)(text), ...(handle === null ? {} : { handle }) }),
  )
  if (answer.status === 200 && typeof answer.body.handle === 'string') {
    const inboxId = typeof answer.body.inboxId === 'string' ? answer.body.inboxId : null
    return { handle: answer.body.handle, inboxId, status: 'restored' }
  }
  const code = answer.body.error
  if (answer.status === 404 && code === 'no_account') return { status: 'no_account' }
  if (answer.status === 409 && code === 'handle_needed') return { status: 'handle_needed' }
  if (answer.status === 409 && code === 'not_held') return { status: 'not_held' }
  throw refused(answer)
}

/** The old device leaves the text the new device is to sign, with its HMAC on the QR's secret. */
export async function offerDevice(
  newDeviceKeyHex: string,
  text: string,
  macHex: string,
  device?: DeviceKey,
): Promise<void> {
  const answer = await signedCall(
    '/devices/offer',
    device ?? (await loadDeviceKey()),
    (nonce) => SIGNED_MESSAGE.deviceOffer(newDeviceKeyHex, sha256Hex(text), macHex, nonce),
    () => ({ device: newDeviceKeyHex, mac: macHex, text }),
  )
  if (answer.status !== 200 || answer.body.offered !== true) throw refused(answer)
}

/** The old device reads the new device's answer: its identity signature (hex), or null while it has none. */
export async function readOfferAnswer(newDeviceKeyHex: string, device?: DeviceKey): Promise<string | null> {
  const answer = await signedCall(
    '/devices/offer',
    device ?? (await loadDeviceKey()),
    (nonce) => SIGNED_MESSAGE.deviceOfferRead(newDeviceKeyHex, nonce),
    () => ({ device: newDeviceKeyHex }),
  )
  if (answer.status === 404 && answer.body.error === 'no_offer') return null
  if (answer.status !== 200) throw refused(answer)
  return typeof answer.body.identitySignature === 'string' ? answer.body.identitySignature : null
}

/** The new device reads the offer made for it, or null while none stands. */
export async function readOffer(device: DeviceKey): Promise<{ text: string; mac: string } | null> {
  const answer = await signedCall('/devices/approve', device, (nonce) => SIGNED_MESSAGE.deviceApprove(null, nonce))
  if (answer.status === 404 && answer.body.error === 'no_offer') return null
  if (answer.status !== 200 || typeof answer.body.text !== 'string' || typeof answer.body.mac !== 'string') {
    throw refused(answer)
  }
  return { mac: answer.body.mac, text: answer.body.text }
}

/** The new device answers the offer with its identity signature; Edge adds it to the account. */
export async function answerOffer(
  device: DeviceKey,
  identitySignatureHex: string,
): Promise<{ handle: string | null; inboxId: string | null }> {
  const answer = await signedCall(
    '/devices/approve',
    device,
    (nonce) => SIGNED_MESSAGE.deviceApprove(sha256Hex(identitySignatureHex), nonce),
    () => ({ identitySignature: identitySignatureHex }),
  )
  if (answer.status !== 200) throw refused(answer)
  return {
    handle: typeof answer.body.handle === 'string' ? answer.body.handle : null,
    inboxId: typeof answer.body.inboxId === 'string' ? answer.body.inboxId : null,
  }
}

/** Revokes devices by their subjects (`k1_…`) with the recovery key; the ones that were active. */
export async function revokeDevicesOnEdge(
  subjects: readonly string[],
  recovery: RecoveryEdgeKey,
  device?: DeviceKey,
): Promise<string[]> {
  const answer = await signedCall(
    '/devices/revoke',
    device ?? (await loadDeviceKey()),
    (nonce) => SIGNED_MESSAGE.devicesRevoke(subjects, nonce),
    (text) => ({ ...recoveryProof(recovery)(text), devices: subjects }),
  )
  if (answer.status !== 200 || !Array.isArray(answer.body.revoked)) throw refused(answer)
  return answer.body.revoked.filter((subject): subject is string => typeof subject === 'string')
}

/** This device leaves its account: Edge revokes its key. */
export async function leaveOnEdge(device?: DeviceKey): Promise<void> {
  const answer = await signedCall('/devices/leave', device ?? (await loadDeviceKey()), (nonce) =>
    SIGNED_MESSAGE.deviceLeave(nonce),
  )
  if (answer.status !== 200) throw refused(answer)
}

export interface EdgeDevice {
  readonly subject: string
  readonly addedAt: string
  readonly via: 'first' | 'move' | 'code' | 'qr'
  readonly revokedAt: string | null
  /** The device that asked. */
  readonly self: boolean
}

const VIAS: readonly EdgeDevice['via'][] = ['first', 'move', 'code', 'qr']

function deviceOf(value: unknown): EdgeDevice | null {
  if (!value || typeof value !== 'object') return null
  const item = value as Record<string, unknown>
  const via = VIAS.find((known) => known === item.via)
  if (typeof item.subject !== 'string' || typeof item.addedAt !== 'string' || !via) return null
  const revokedAt = typeof item.revokedAt === 'string' ? item.revokedAt : null
  return { addedAt: item.addedAt, revokedAt, self: item.self === true, subject: item.subject, via }
}

/** The account's devices, and whether it has a recovery key. */
export async function listDevicesOnEdge(device?: DeviceKey): Promise<{ recovery: boolean; devices: EdgeDevice[] }> {
  const answer = await signedCall('/devices', device ?? (await loadDeviceKey()), (nonce) =>
    SIGNED_MESSAGE.devicesList(nonce),
  )
  if (answer.status !== 200 || !Array.isArray(answer.body.devices)) throw refused(answer)
  const devices = answer.body.devices.map(deviceOf).filter((device): device is EdgeDevice => device !== null)
  return { devices, recovery: answer.body.recovery === true }
}
