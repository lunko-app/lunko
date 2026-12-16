import { describe, expect, it } from '@jest/globals'
import { encodeRecoveryCode } from '@/features/account/util/recovery-code'
import {
  encodeRecoveryKey,
  groupMatches,
  newRecoveryKey,
  pickCheckGroups,
  readTypedRecoveryCode,
  RECOVERY_KEY_CODE_LENGTH,
  recoveryKeyCharacters,
} from '@/features/account/util/recovery-key-code'

// Known answers computed apart from this code, with node:crypto and BigInt (the vectors script in the
// evidence of the change): the format is for good, so these must never change.
const KEY = Uint8Array.from({ length: 16 }, (_, index) => index)
const KEY_CODE = '000G40R40M30E209185GR38E1XTW'
const ZERO_CODE = '00000000000000000000000001ZG'

describe('the recovery key code', () => {
  it('writes 16 bytes and their checksum as 28 characters in seven groups of four', () => {
    expect(RECOVERY_KEY_CODE_LENGTH).toBe(28)
    expect(recoveryKeyCharacters(KEY)).toBe(KEY_CODE)
    expect(recoveryKeyCharacters(new Uint8Array(16))).toBe(ZERO_CODE)
    expect(encodeRecoveryKey(KEY)).toBe('000G 40R4 0M30 E209 185G R38E 1XTW')
  })

  it('reads back what it wrote, in any case, with any separators and look-alike letters', async () => {
    const typed = ' ooog-4or4 om3o e2o9\n185g r38e ixtw '
    const read = await readTypedRecoveryCode(typed)
    expect(read.kind).toBe('key')
    expect(read.kind === 'key' && Array.from(read.key)).toEqual(Array.from(KEY))
  })

  it('round-trips random keys', async () => {
    for (let round = 0; round < 50; round += 1) {
      const key = newRecoveryKey()
      const read = await readTypedRecoveryCode(encodeRecoveryKey(key))
      expect(read.kind === 'key' && Array.from(read.key)).toEqual(Array.from(key))
    }
  })

  it('catches a typo before anything leaves the phone', async () => {
    const typo = `${KEY_CODE.slice(0, 10)}${KEY_CODE[10] === 'A' ? 'B' : 'A'}${KEY_CODE.slice(11)}`
    expect(await readTypedRecoveryCode(typo)).toEqual({ kind: 'bad', problem: 'checksum' })
    expect(await readTypedRecoveryCode(KEY_CODE.slice(0, 27))).toEqual({ kind: 'bad', problem: 'length' })
    expect(await readTypedRecoveryCode(`${KEY_CODE.slice(0, 27)}U`)).toEqual({ kind: 'bad', problem: 'characters' })
    expect(await readTypedRecoveryCode('  ')).toEqual({ kind: 'bad', problem: 'empty' })
  })

  it('tells the code of 1.1.1–1.2.0 apart by its length and reads its seed', async () => {
    const seed = Uint8Array.from({ length: 32 }, (_, index) => 255 - index)
    const read = await readTypedRecoveryCode(await encodeRecoveryCode(seed))
    expect(read.kind).toBe('seed')
    expect(read.kind === 'seed' && Array.from(read.seed)).toEqual(Array.from(seed))
  })

  it('asks for two different groups and accepts them typed loosely', () => {
    for (let round = 0; round < 200; round += 1) {
      const [first, second] = pickCheckGroups()
      expect(first).toBeGreaterThanOrEqual(0)
      expect(second).toBeLessThanOrEqual(6)
      expect(first).toBeLessThan(second)
    }
    expect(groupMatches(KEY, 6, '1xtw')).toBe(true)
    expect(groupMatches(KEY, 0, 'ooog')).toBe(true)
    expect(groupMatches(KEY, 0, '000H')).toBe(false)
  })
})
