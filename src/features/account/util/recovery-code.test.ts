import { describe, expect, it } from '@jest/globals'

import {
  decodeRecoveryCode,
  encodeRecoveryCode,
  normalizeRecoveryCode,
  RECOVERY_ALPHABET,
  RECOVERY_CODE_LENGTH,
} from './recovery-code'

// The recovery key is the device key's seed with a checksum, in Crockford's base32. The vectors
// below were computed apart from this code (Python: hashlib.sha256 and int.to_bytes), so the
// encoding is checked against the format, not against itself.

const VECTORS: [Uint8Array, string][] = [
  [
    Uint8Array.from({ length: 32 }, (_, index) => index),
    '000G 40R4 0M30 E209 185G R38E 1W81 24GK 2GAH C5RR 34D1 P70X 3RFP 63ED',
  ],
  [new Uint8Array(32), '0000 0000 0000 0000 0000 0000 0000 0000 0000 0000 0000 0000 0006 CT3T'],
  [new Uint8Array(32).fill(255), 'ZZZZ ZZZZ ZZZZ ZZZZ ZZZZ ZZZZ ZZZZ ZZZZ ZZZZ ZZZZ ZZZZ ZZZZ ZZZT Z5GK'],
]

function randomSeed(): Uint8Array {
  return globalThis.crypto.getRandomValues(new Uint8Array(32))
}

/** The code with one character changed to another letter of the alphabet. */
function withTypo(code: string, position: number): string {
  const characters = code.replace(/ /g, '').split('')
  const at = RECOVERY_ALPHABET.indexOf(characters[position])
  characters[position] = RECOVERY_ALPHABET[(at + 7) % RECOVERY_ALPHABET.length]
  return characters.join('')
}

describe('the recovery key as a code', () => {
  it('writes the known seeds as the independently computed codes', async () => {
    for (const [seed, code] of VECTORS) expect(await encodeRecoveryCode(seed)).toBe(code)
  })

  it('is 56 characters of the alphabet in fourteen groups of four: a code, not words', async () => {
    const code = await encodeRecoveryCode(randomSeed())
    expect(RECOVERY_CODE_LENGTH).toBe(56)
    expect(code).toMatch(/^[0-9A-HJKMNP-TV-Z]{4}( [0-9A-HJKMNP-TV-Z]{4}){13}$/)
  })

  it('reads every code back as the same seed', async () => {
    for (let round = 0; round < 50; round += 1) {
      const seed = randomSeed()
      const decoded = await decodeRecoveryCode(await encodeRecoveryCode(seed))
      expect(decoded).toEqual({ ok: true, seed })
    }
    for (const [seed, code] of VECTORS) expect(await decodeRecoveryCode(code)).toEqual({ ok: true, seed })
  })

  it('forgives case, spaces, dashes, line breaks and the look-alike letters', async () => {
    const seed = randomSeed()
    const code = await encodeRecoveryCode(seed)
    const typedBack = [
      code.toLowerCase(),
      code.replace(/ /g, '-'),
      code.replace(/ /g, ''),
      `  ${code.replace(/ /g, '\n')}  `,
      code.replace(/ /g, ' – '),
      code.replace(/0/g, 'O').replace(/1/g, 'l'),
      code.replace(/1/g, 'I').toLowerCase(),
    ]
    for (const text of typedBack) expect(await decodeRecoveryCode(text)).toEqual({ ok: true, seed })
    expect(normalizeRecoveryCode('ab-cd ef​gh')).toBe('ABCDEFGH')
  })

  it('catches a typo in any place with the checksum', async () => {
    const code = await encodeRecoveryCode(randomSeed())
    for (let position = 0; position < RECOVERY_CODE_LENGTH; position += 1) {
      expect(await decodeRecoveryCode(withTypo(code, position))).toEqual({ ok: false, problem: 'checksum' })
    }
  })

  it('names what is wrong with something that is not a code', async () => {
    const code = (await encodeRecoveryCode(randomSeed())).replace(/ /g, '')
    expect(await decodeRecoveryCode('')).toEqual({ ok: false, problem: 'empty' })
    expect(await decodeRecoveryCode(' - ')).toEqual({ ok: false, problem: 'empty' })
    expect(await decodeRecoveryCode(code.slice(0, 52))).toEqual({ ok: false, problem: 'length' })
    expect(await decodeRecoveryCode(`${code}0`)).toEqual({ ok: false, problem: 'length' })
    expect(await decodeRecoveryCode(`U${code.slice(1)}`)).toEqual({ ok: false, problem: 'characters' })
    expect(await decodeRecoveryCode('pumpkin unicorn')).toEqual({ ok: false, problem: 'characters' })
    expect(await decodeRecoveryCode('apple banana cherry')).toEqual({ ok: false, problem: 'length' })
  })

  it('takes only a 32-byte seed', async () => {
    await expect(encodeRecoveryCode(new Uint8Array(31))).rejects.toThrow('32 bytes')
  })
})
