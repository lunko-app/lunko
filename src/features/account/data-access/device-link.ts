import { Platform } from 'react-native'

import { type DeviceKey, loadDeviceKey, rememberDeviceKeyName } from '@/features/account/data-access/device-key'
import { answerOffer, offerDevice, readOffer, readOfferAnswer } from '@/features/account/data-access/edge-devices'
import { writeRecoveryRecord } from '@/features/account/data-access/recovery-store'
import {
  encodeLinkQr,
  LINK_TTL_MS,
  type LinkDeviceType,
  linkMac,
  type LinkQr,
  linkTextInbox,
  sameMac,
} from '@/features/account/util/link-qr'
import { markInboxLinked } from '@/features/messaging/data-access/inbox-binding'
import {
  linkIdentityAddress,
  openSharedMessaging,
  signLinkText,
  waitForLinkedInbox,
} from '@/features/messaging/data-access/shared-messaging'

// Joining an account by QR:
// 1. The new device shows a QR: its messaging address, its Edge key, a one-time secret, its kind; two minutes.
// 2. A device of the account scans it (Menu → Devices → Connect), asks the network for the text the new device signs
//    to join the inbox, and leaves it on Edge with an HMAC on the QR's secret.
// 3. The new device takes the text only with that HMAC and only when it links its own address alone, signs it and
//    answers on Edge; Edge adds its key to the account and names the account.
// 4. The account's device reads the signature and applies it: the new device's identity is in the inbox. The new
//    device waits for that before it opens its chats, so it never makes an inbox of its own.

const POLL_MS = 2_000

/** The phone joined Edge's account, but the account's device never put it into the inbox in time. */
export class LinkNotFinishedError extends Error {
  constructor() {
    super('the account’s device did not finish adding this device')
    this.name = 'LinkNotFinishedError'
  }
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

/** This device's kind, from the fixed list. */
export function thisDeviceType(): LinkDeviceType {
  if (Platform.OS === 'ios') return 'iphone'
  if (Platform.OS === 'android') return 'android'
  return 'browser'
}

export interface LinkOffer {
  readonly qr: string
  readonly expiresAt: number
  readonly secret: Uint8Array
  readonly address: string
  readonly device: DeviceKey
}

/** A new device: a fresh QR for two minutes; its device key and messaging key are made now if it has none. */
export async function newLinkOffer(): Promise<LinkOffer> {
  const [device, address] = await Promise.all([loadDeviceKey(), linkIdentityAddress()])
  const secret = globalThis.crypto.getRandomValues(new Uint8Array(32))
  const expiresAt = Date.now() + LINK_TTL_MS
  const qr = encodeLinkQr({ address, edgeKey: device.publicKeyHex, expiresAt, secret, type: thisDeviceType() })
  return { address, device, expiresAt, qr, secret }
}

export interface LinkText {
  readonly text: string
  readonly inboxId: string
}

/**
 * The new device waits for the text an account's device left for it, while `live()` and until its QR runs out. A
 * text without the QR's HMAC, or one that asks for more than adding this device's own address, is never signed.
 */
export async function waitForLinkText(offer: LinkOffer, live: () => boolean): Promise<LinkText | null> {
  while (live() && Date.now() < offer.expiresAt) {
    const found = await readOffer(offer.device).catch(() => null)
    if (found && sameMac(found.mac, linkMac(offer.secret, found.text))) {
      const inboxId = linkTextInbox(found.text, offer.address)
      if (inboxId) return { inboxId, text: found.text }
    }
    await sleep(POLL_MS)
  }
  return null
}

/**
 * The new device signs its own addition and answers on Edge, then waits until the account's device has put it into
 * the inbox. After that the phone knows its @name, its inbox and the account's recovery identity. When the account's
 * device stops before that, Edge has the key already: a new QR from the same device tries again, and Edge takes it.
 */
export async function joinByLink(
  offer: LinkOffer,
  found: LinkText,
  until = Date.now() + LINK_TTL_MS,
): Promise<{ handle: string; inboxId: string }> {
  const signature = await signLinkText(found.text)
  const answer = await answerOffer(offer.device, signature)
  if (!answer.handle || answer.inboxId !== found.inboxId) throw new Error('Edge named another account')
  const recoveryAddress = await waitForLinkedInbox(found.inboxId, until)
  if (recoveryAddress === null) throw new LinkNotFinishedError()
  await rememberDeviceKeyName(offer.device.publicKeyHex, answer.handle)
  await markInboxLinked(answer.handle, found.inboxId)
  // This phone never saw the recovery key: it keeps only the address of its identity, to check a typed key against.
  await writeRecoveryRecord({ address: recoveryAddress, archive: '', edge: '', saved: false })
  return { handle: answer.handle, inboxId: found.inboxId }
}

/**
 * A device of the account links the device of a scanned QR (already confirmed by the person): the text from the
 * network goes to Edge with the QR's HMAC; the new device's signature, once it answers, goes into the inbox.
 * `expired` when the QR ran out first.
 */
export async function linkScannedDevice(qr: LinkQr, live: () => boolean): Promise<'linked' | 'expired'> {
  const session = await openSharedMessaging()
  if (!session.linkDevice) throw new Error('this messaging session cannot link a device')
  const link = await session.linkDevice(qr.address)
  await offerDevice(qr.edgeKey, link.text, linkMac(qr.secret, link.text))
  while (live() && Date.now() < qr.expiresAt) {
    const signature = await readOfferAnswer(qr.edgeKey).catch(() => null)
    if (signature) {
      await link.finish(signature)
      return 'linked'
    }
    await sleep(POLL_MS)
  }
  return 'expired'
}
