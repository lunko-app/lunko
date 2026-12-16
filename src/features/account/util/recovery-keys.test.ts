import { describe, expect, it } from '@jest/globals'
import { createPublicKey, verify } from 'node:crypto'

import { fromHex, toHex } from '@/features/account/util/ed25519'
import { addressOf, deriveRecoveryKeys } from '@/features/account/util/recovery-keys'

// Known answers computed apart from this code, with node:crypto and BigInt (HKDF-SHA256, the Ed25519
// public key, and the reduction of 48 bytes into the scalar field): the derivation is for good.
const KEY = Uint8Array.from({ length: 16 }, (_, index) => index)
const EDGE_PUBLIC = 'dd874cd5f85d5e2cdf469070f52be1581b098c7d61dd0077d715996d57a26365'
const XMTP_SCALAR = 'e2a65d48baf4fc743f8fc3068ae64c3b910dbf5e8687bf76e9838a001e1508fc'
const ARCHIVE = 'bec2867947bd2bdcc56bb610682b4b0aa3ae12cdda97c1479ca48e4374913387'

function edgeVerifies(publicKeyHex: string, text: string, signatureHex: string): boolean {
  const spki = Buffer.concat([Buffer.from('302a300506032b6570032100', 'hex'), Buffer.from(publicKeyHex, 'hex')])
  const key = createPublicKey({ format: 'der', key: spki, type: 'spki' })
  return verify(null, Buffer.from(text), key, Buffer.from(signatureHex, 'hex'))
}

describe('the keys of a recovery key', () => {
  it('derives the same Edge key, recovery identity and copy key as an independent HKDF', () => {
    const keys = deriveRecoveryKeys(KEY)
    expect(keys.edge.publicKeyHex).toBe(EDGE_PUBLIC)
    expect(keys.identity.address).toBe(addressOf(fromHex(XMTP_SCALAR)))
    expect(toHex(keys.archive)).toBe(ARCHIVE)
  })

  it('signs for Lunko Edge with Ed25519 that node:crypto verifies', () => {
    const keys = deriveRecoveryKeys(KEY)
    const text = 'LUNKO recovery set v1\nrecovery: x\nnext: -\nnonce: n'
    const signature = keys.edge.sign(text)
    expect(signature).toMatch(/^[0-9a-f]{128}$/)
    expect(edgeVerifies(keys.edge.publicKeyHex, text, signature)).toBe(true)
    expect(edgeVerifies(keys.edge.publicKeyHex, `${text}!`, signature)).toBe(false)
  })

  it('gives the Ethereum address of a known private key', () => {
    const one = new Uint8Array(32)
    one[31] = 1
    expect(addressOf(one)).toBe('0x7e5f4552091a69125d5dfcb7b8c2659029395bdf')
  })

  it('hands the messaging SDK the scalar an independent reduction gives', () => {
    expect(toHex(deriveRecoveryKeys(KEY).identity.privateKey)).toBe(XMTP_SCALAR)
  })

  it('refuses a key of the wrong length', () => {
    expect(() => deriveRecoveryKeys(new Uint8Array(32))).toThrow('16 bytes')
  })
})
