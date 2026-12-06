import { describe, expect, it } from '@jest/globals'

import { signInBytes } from './sign-in-bytes'

const encoder = new TextEncoder()
const message =
  'lunko.app wants you to sign in with your Solana account:\nAbc\n\nLink this wallet to your LUNKO account.'

function base64(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString('base64')
}

describe('signInBytes', () => {
  it('decodes the base64 text that the wallet library hands over as UTF-8 bytes', () => {
    const raw = encoder.encode(message)
    expect(signInBytes(encoder.encode(base64(raw)))).toEqual(raw)
  })

  it('decodes base64url without padding from the sign-in fallback', () => {
    const raw = new Uint8Array([251, 255, 190, 0, 1, 2, 3])
    const url = base64(raw).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
    expect(signInBytes(encoder.encode(url))).toEqual(raw)
  })

  it('keeps raw message bytes and raw signatures as they are', () => {
    const raw = encoder.encode(message)
    expect(signInBytes(raw)).toBe(raw)
    const signature = new Uint8Array(64).map((_, index) => (index * 37 + 200) % 256)
    expect(signInBytes(signature)).toBe(signature)
  })

  it('turns a 64-byte signature sent as base64 into 64 bytes', () => {
    const signature = new Uint8Array(64).map((_, index) => index)
    expect(signInBytes(encoder.encode(base64(signature)))).toEqual(signature)
  })
})
