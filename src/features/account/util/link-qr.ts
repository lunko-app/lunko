import { hmac } from '@noble/hashes/hmac.js'
import { sha256 } from '@noble/hashes/sha2.js'

import { fromHex, toHex } from '@/features/account/util/ed25519'

// The QR a new device shows to join an account. Never a link: only the camera in
// «Menu → Devices → Connect» reads it. It carries the new device's messaging address and Edge key, a one-time
// 32-byte secret and the device's kind from a fixed list (never free text), and lives two minutes. The text the
// new device signs travels through Edge with an HMAC-SHA256 on that secret: the new device checks its own address
// itself, and the HMAC tells it the inbox in the text is the one of the device that scanned its QR.

export const LINK_TTL_MS = 120_000
export const LINK_DEVICE_TYPES = ['android', 'iphone', 'windows', 'mac', 'linux', 'browser'] as const
export type LinkDeviceType = (typeof LINK_DEVICE_TYPES)[number]

/** The kinds as people read them: product names, the same in every language. */
export const LINK_DEVICE_NAMES: Record<LinkDeviceType, string> = {
  android: 'Android',
  browser: 'Browser',
  iphone: 'iPhone',
  linux: 'Linux',
  mac: 'Mac',
  windows: 'Windows',
}

export interface LinkQr {
  /** The new device's messaging address, lower case with 0x. */
  readonly address: string
  /** The new device's Edge key, 64 hex. */
  readonly edgeKey: string
  readonly secret: Uint8Array
  readonly type: LinkDeviceType
  /** ms. */
  readonly expiresAt: number
}

const PREFIX = 'LUNKO-LINK'

export function encodeLinkQr(qr: LinkQr): string {
  return [PREFIX, '1', qr.address, qr.edgeKey, toHex(qr.secret), qr.type, Math.floor(qr.expiresAt / 1000)].join(':')
}

/** The QR read by the camera: its parts, `expired` when its two minutes are over, null for anything else. */
export function decodeLinkQr(text: string, now = Date.now()): LinkQr | 'expired' | null {
  const parts = text.trim().split(':')
  if (parts.length !== 7 || parts[0] !== PREFIX || parts[1] !== '1') return null
  const [, , address, edgeKey, secret, type, expires] = parts as [
    string,
    string,
    string,
    string,
    string,
    string,
    string,
  ]
  if (!/^0x[0-9a-f]{40}$/.test(address) || !/^[0-9a-f]{64}$/.test(edgeKey) || !/^[0-9a-f]{64}$/.test(secret))
    return null
  const kind = LINK_DEVICE_TYPES.find((item) => item === type)
  if (!kind || !/^[0-9]{10}$/.test(expires)) return null
  const expiresAt = Number(expires) * 1000
  // A QR that claims to live longer than two minutes from now was not made by LUNKO.
  if (expiresAt > now + LINK_TTL_MS + 5_000) return null
  if (expiresAt <= now) return 'expired'
  return { address, edgeKey, expiresAt, secret: fromHex(secret), type: kind }
}

/** HMAC-SHA256 of the text on the QR's secret, hex. */
export function linkMac(secret: Uint8Array, text: string): string {
  return toHex(hmac(sha256, secret, new TextEncoder().encode(text)))
}

/** Compares two hex MACs in time that does not depend on where they differ. */
export function sameMac(one: string, other: string): boolean {
  if (one.length !== other.length) return false
  let diff = 0
  for (let index = 0; index < one.length; index += 1) diff |= one.charCodeAt(index) ^ other.charCodeAt(index)
  return diff === 0
}

/**
 * The text the new device is asked to sign, read before it signs: an XMTP inbox authentication that only links its
 * own address to one inbox, and nothing else. Its inbox, or null for any other text.
 */
export function linkTextInbox(text: string, ownAddress: string): string | null {
  const lines = text.split('\n').map((line) => line.trim())
  if (lines[0] !== 'XMTP : Authenticate to inbox') return null
  const inbox = lines.filter((line) => line.startsWith('Inbox ID: '))
  if (inbox.length !== 1) return null
  const inboxId = inbox[0]!.slice('Inbox ID: '.length)
  if (!/^[0-9a-f]{64}$/.test(inboxId)) return null
  const actions = lines.filter((line) => line.startsWith('- '))
  if (actions.length !== 1 || actions[0] !== '- Link address to inbox') return null
  const addresses = lines.filter((line) => line.startsWith('(Address: '))
  if (addresses.length !== 1 || addresses[0]!.toLowerCase() !== `(address: ${ownAddress})`) return null
  return inboxId
}
