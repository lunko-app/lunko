import { getBase64Encoder } from '@solana/kit'

// The sign-in result of `@wallet-ui/react-native-kit` 4.x carries the wallet's base64 strings as
// their UTF-8 bytes (it calls TextEncoder on them), and the protocol's sign-in fallback for wallets
// without native SIWS returns the message as base64url. Edge needs the real bytes, so this undoes both.

const BASE64_TEXT = /^[A-Za-z0-9+/_-]+={0,2}$/

/** The real bytes behind a sign-in field, whether the library handed over raw bytes or base64 text. */
export function signInBytes(value: Uint8Array): Uint8Array {
  let text: string
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(value)
  } catch {
    return value
  }
  if (!BASE64_TEXT.test(text)) return value
  const standard = text.replace(/-/g, '+').replace(/_/g, '/')
  const padded = standard + '='.repeat((4 - (standard.length % 4)) % 4)
  return new Uint8Array(getBase64Encoder().encode(padded))
}
