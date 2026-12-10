import { describe, expect, it } from '@jest/globals'
import { createPublicKey, verify, webcrypto } from 'node:crypto'

import {
  fromHex,
  generateKeyMaterial,
  importSigningKey,
  pkcs8FromSeed,
  seedFromPkcs8,
  signText,
  toHex,
} from './ed25519'
import { SIGNED_MESSAGE } from './signed-messages'

const subtle = webcrypto.subtle as unknown as SubtleCrypto

/** The check Lunko Edge runs (server/edge/src/auth.ts): SPKI prefix + raw key, then verify. */
function edgeAccepts(publicKeyHex: string, message: string, signatureHex: string): boolean {
  const spki = Buffer.concat([Buffer.from('302a300506032b6570032100', 'hex'), Buffer.from(publicKeyHex, 'hex')])
  const key = createPublicKey({ format: 'der', key: spki, type: 'spki' })
  return verify(null, Buffer.from(message, 'utf8'), key, Buffer.from(signatureHex, 'hex'))
}

describe('device key', () => {
  it('signs the name claim so that Lunko Edge accepts it, and only for that name', async () => {
    const material = await generateKeyMaterial(subtle)
    const key = await importSigningKey(subtle, material.seed)
    const message = SIGNED_MESSAGE.nameClaim('anna_k', '1765000000.abc.mac')
    const signature = toHex(await signText(subtle, key, message))

    expect(toHex(material.publicKey)).toMatch(/^[0-9a-f]{64}$/)
    expect(signature).toMatch(/^[0-9a-f]{128}$/)
    expect(edgeAccepts(toHex(material.publicKey), message, signature)).toBe(true)
    expect(
      edgeAccepts(toHex(material.publicKey), SIGNED_MESSAGE.nameClaim('anna_x', '1765000000.abc.mac'), signature),
    ).toBe(false)
  })

  it('gets the same key back from the saved seed', async () => {
    const material = await generateKeyMaterial(subtle)
    const again = await importSigningKey(subtle, fromHex(toHex(material.seed)))
    const message = SIGNED_MESSAGE.messagingToken('1765000000.def.mac')

    expect(edgeAccepts(toHex(material.publicKey), message, toHex(await signText(subtle, again, message)))).toBe(true)
  })

  it('reads the seed from the short and the long PKCS#8 form', () => {
    const seed = Uint8Array.from({ length: 32 }, (_, index) => index)
    const short = pkcs8FromSeed(seed)
    const long = Uint8Array.from([...short.slice(0, 2), ...short.slice(2), 0xa1, 0x23, 0x03, 0x21, 0x00, ...seed])

    expect(toHex(seedFromPkcs8(short))).toBe(toHex(seed))
    expect(toHex(seedFromPkcs8(long))).toBe(toHex(seed))
    expect(() => seedFromPkcs8(Uint8Array.from([1, 2, 3]))).toThrow(/encoding/)
  })

  it('refuses hex it cannot read', () => {
    expect(() => fromHex('ABCD')).toThrow(/hexadecimal/)
    expect(() => fromHex('abc')).toThrow(/hexadecimal/)
  })
})

describe('signed messages', () => {
  it('match the texts Lunko Edge rebuilds, word for word', () => {
    expect(SIGNED_MESSAGE.nameClaim('anna_k', 'n1')).toBe('LUNKO name claim v1\nhandle: anna_k\nnonce: n1')
    expect(SIGNED_MESSAGE.messagingToken('n2')).toBe('LUNKO messaging token v1\nnonce: n2')
    expect(SIGNED_MESSAGE.accountDelete('anna_k', 'n3')).toBe('LUNKO account delete v1\nhandle: anna_k\nnonce: n3')
    expect(SIGNED_MESSAGE.report('ab', 'cd', 'n4')).toBe('LUNKO report v1\ninbox: ab\nsha256: cd\nnonce: n4')
    expect(SIGNED_MESSAGE.feedback('ef', 'n5')).toBe('LUNKO feedback v1\nsha256: ef\nnonce: n5')
  })
})
