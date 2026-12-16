import { sha256 } from '@noble/hashes/sha2.js'

import { fromHex } from '@/features/account/util/ed25519'

// How Lunko Edge names a device key (server/edge/src/auth.ts, `keySubject`): `k1_` and the first 32 base64url
// characters of SHA-256 over "lunko-subject-v1" and the key. The device list on Edge carries only this name, so a
// device names itself the same way in the note it leaves for the account's other devices.

const PREFIX = new TextEncoder().encode('lunko-subject-v1')
const BASE64URL = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_'

function base64url(bytes: Uint8Array): string {
  let out = ''
  for (let index = 0; index < bytes.length; index += 3) {
    const chunk = (bytes[index]! << 16) | ((bytes[index + 1] ?? 0) << 8) | (bytes[index + 2] ?? 0)
    const left = bytes.length - index
    out += BASE64URL[(chunk >> 18) & 63]! + BASE64URL[(chunk >> 12) & 63]!
    if (left > 1) out += BASE64URL[(chunk >> 6) & 63]!
    if (left > 2) out += BASE64URL[chunk & 63]!
  }
  return out
}

/** Edge's name for the device key with this public key (64 hex). */
export function deviceSubject(publicKeyHex: string): string {
  const key = fromHex(publicKeyHex)
  const input = new Uint8Array(PREFIX.length + key.length)
  input.set(PREFIX)
  input.set(key, PREFIX.length)
  return `k1_${base64url(sha256(input)).slice(0, 32)}`
}
