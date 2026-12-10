import { describe, expect, it } from '@jest/globals'

import { isAvailable, isKeyExistsError, isVectorMessage, sign } from './signer'

const vectorMessage = () => new Uint8Array([...new TextEncoder().encode('vector:'), ...new Uint8Array(32).fill(7)])

describe('the native signer, its JavaScript side', () => {
  it('knows a Vector message: "vector:" and 32 bytes, nothing else', () => {
    expect(isVectorMessage(vectorMessage())).toBe(true)
    expect(isVectorMessage(vectorMessage().subarray(0, 38))).toBe(false)
    const other = vectorMessage()
    other[0] = 0x56
    expect(isVectorMessage(other)).toBe(false)
    expect(isVectorMessage(new Uint8Array(1000))).toBe(false)
  })

  it('refuses anything else before the key is reached', async () => {
    await expect(sign(new Uint8Array(1000))).rejects.toThrow('Only a Vector message is signed')
  })

  it('knows the native answer for a key that is already on the phone', () => {
    expect(isKeyExistsError(Object.assign(new Error('exists'), { code: 'ERR_PQ_KEY_EXISTS' }))).toBe(true)
    expect(isKeyExistsError(Object.assign(new Error('none'), { code: 'ERR_PQ_NO_KEY' }))).toBe(false)
    expect(isKeyExistsError('ERR_PQ_KEY_EXISTS')).toBe(false)
    expect(isKeyExistsError(null)).toBe(false)
  })

  it('is absent where the native module is not linked', () => {
    expect(isAvailable()).toBe(false)
  })
})
