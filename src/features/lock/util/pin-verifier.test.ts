import { describe, expect, it, jest } from '@jest/globals'
import { scrypt } from 'node:crypto'

import { matchPin, SCRYPT_PARAMS, sameBytesConstantTime, TAG_BYTES, type DeriveTag } from './pin-verifier'

const derive: DeriveTag = (pin, salt) =>
  new Promise((resolve, reject) =>
    scrypt(pin, salt, TAG_BYTES, { ...SCRYPT_PARAMS, N: 2 ** 10 }, (error, key) =>
      error ? reject(error) : resolve(new Uint8Array(key)),
    ),
  )

const salt = new Uint8Array(16).fill(7)

async function tagsFor(pin: string, duress: string | null) {
  return {
    duress: duress ? await derive(duress, salt) : new Uint8Array(TAG_BYTES).fill(9),
    pin: await derive(pin, salt),
    salt,
  }
}

describe('the PIN check', () => {
  it('tells the PIN, the duress PIN and a wrong PIN apart', async () => {
    const tags = await tagsFor('480913', '319084')
    await expect(matchPin('480913', tags, derive)).resolves.toBe('pin')
    await expect(matchPin('319084', tags, derive)).resolves.toBe('duress')
    await expect(matchPin('480914', tags, derive)).resolves.toBe('wrong')
  })

  it('never matches the random duress tag that stands in when no duress PIN is set', async () => {
    const tags = await tagsFor('480913', null)
    await expect(matchPin('000000', tags, derive)).resolves.toBe('wrong')
  })

  it('opens with the PIN when both tags match (a cut-off write)', async () => {
    const pinTag = await derive('480913', salt)
    await expect(matchPin('480913', { duress: pinTag, pin: pinTag, salt }, derive)).resolves.toBe('pin')
  })

  it('derives exactly once per try', async () => {
    const counted = jest.fn(derive)
    await matchPin('480913', await tagsFor('480913', '319084'), counted)
    expect(counted).toHaveBeenCalledTimes(1)
  })
})

describe('the constant-time comparison', () => {
  it('compares bytes and lengths', () => {
    expect(sameBytesConstantTime(Uint8Array.of(1, 2, 3), Uint8Array.of(1, 2, 3))).toBe(true)
    expect(sameBytesConstantTime(Uint8Array.of(1, 2, 3), Uint8Array.of(1, 2, 4))).toBe(false)
    expect(sameBytesConstantTime(Uint8Array.of(1, 2, 3), Uint8Array.of(1, 2))).toBe(false)
    expect(sameBytesConstantTime(Uint8Array.of(1, 2), Uint8Array.of(1, 2, 0))).toBe(false)
  })
})
