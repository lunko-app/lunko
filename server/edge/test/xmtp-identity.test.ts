// The messaging identity checks against what the XMTP SDK itself made (8.0.0, a throwaway key whose
// public values only are kept here: its address, the inbox libxmtp derived, its signature over a
// binding text), and against signatures made on the spot.

import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { SIGNED_MESSAGE } from '../src/auth.ts'
import { HttpError } from '../src/http.ts'
import { inboxIdOf, parseInboxId, signerAddress } from '../src/xmtp-identity.ts'
import { newIdentity, signAsIdentity } from './fake-identity.ts'

const SDK = {
  address: '0xb9245d2e6040b9138bffdddb80622f8b56fdf479',
  inboxId: 'c2798f459c65f909d92140df2899fe22a4ca51a1fa6e0e64495a4d7174d53bc0',
  text:
    'LUNKO inbox bind v1\nhandle: anna_k\ninbox: c2798f459c65f909d92140df2899fe22a4ca51a1fa6e0e64495a4d7174d53bc0\n' +
    'nonce: 1765195320.AbCdEfGhIjKlMnOpQrStUv.0123456789abcdefghijABCDEFGHIJ_-0123456789a',
  signature:
    '4447d64a6f7af88673a0185289fd6fb97b4164e42bbaee3aef760bef60d72c526d9b8fa4a2968915b6991925796fc5d8ba4b53bd34b8f9236e1af23aa81e08db1c',
}

/** The order of secp256k1's group. */
const N = 0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n

const refusal = (status: number, code: string) => (error: unknown) =>
  error instanceof HttpError && error.status === status && error.code === code

describe('XMTP identity', () => {
  it('recovers the address of a signature the XMTP SDK made, and derives the inbox the SDK derived', () => {
    assert.equal(signerAddress(SDK.text, SDK.signature), SDK.address)
    assert.equal(inboxIdOf(SDK.address), SDK.inboxId)
    assert.equal(
      inboxIdOf(SDK.address.toUpperCase().replace('0X', '0x')),
      SDK.inboxId,
      'the address counts in lowercase',
    )
  })

  it('builds the texts word for word as the app does: the binding text is the one the SDK signed', () => {
    const nonce = '1765195320.AbCdEfGhIjKlMnOpQrStUv.0123456789abcdefghijABCDEFGHIJ_-0123456789a'
    assert.equal(SIGNED_MESSAGE.inboxBind('anna_k', SDK.inboxId, nonce), SDK.text)
    assert.equal(
      SIGNED_MESSAGE.inboxCheck('anna_k', SDK.inboxId, nonce),
      `LUNKO inbox check v1
handle: anna_k
inbox: ${SDK.inboxId}
nonce: ${nonce}`,
    )
  })

  it('reads v as 27 or 28, and as 0 or 1', () => {
    const v = Number.parseInt(SDK.signature.slice(128), 16)
    const zeroBased = SDK.signature.slice(0, 128) + (v - 27).toString(16).padStart(2, '0')
    assert.equal(signerAddress(SDK.text, zeroBased), SDK.address)
  })

  it('finds another address, so another inbox, when the text is not the one signed', () => {
    for (const text of [SDK.text.replace('anna_k', 'anna_kk'), SDK.text.replace('v1', 'v2'), `${SDK.text}\n`]) {
      assert.notEqual(signerAddress(text, SDK.signature), SDK.address, text)
    }
  })

  it('agrees with keys made on the spot', () => {
    for (let round = 0; round < 20; round += 1) {
      const identity = newIdentity()
      const text = `LUNKO inbox bind v1\nhandle: user_${round}\ninbox: ${identity.inboxId}\nnonce: ${round}`
      assert.equal(signerAddress(text, signAsIdentity(identity, text)), identity.address)
    }
  })

  it('refuses the high-s twin of a good signature, a v other than 27, 28, 0 or 1, and other forms', () => {
    const r = SDK.signature.slice(0, 64)
    const s = BigInt(`0x${SDK.signature.slice(64, 128)}`)
    const v = Number.parseInt(SDK.signature.slice(128), 16)
    // The same signature with s mirrored and the recovery bit flipped is valid for the same key.
    const twin = r + (N - s).toString(16).padStart(64, '0') + (v === 27 ? 28 : 27).toString(16)
    assert.throws(() => signerAddress(SDK.text, twin), refusal(401, 'invalid_identity_signature'))
    for (const badV of [2, 3, 26, 29, 30, 255]) {
      const signature = SDK.signature.slice(0, 128) + badV.toString(16).padStart(2, '0')
      assert.throws(() => signerAddress(SDK.text, signature), refusal(400, 'invalid_identity_signature'), String(badV))
    }
    const zeroR = '0'.repeat(64) + SDK.signature.slice(64)
    assert.throws(() => signerAddress(SDK.text, zeroR), refusal(401, 'invalid_identity_signature'))
    for (const form of [
      SDK.signature.toUpperCase(),
      `0x${SDK.signature}`,
      SDK.signature.slice(2),
      `${SDK.signature}00`,
      '',
      42,
      null,
      Buffer.from(SDK.signature, 'hex').toString('base64'),
    ]) {
      assert.throws(() => signerAddress(SDK.text, form), refusal(400, 'invalid_identity_signature'), String(form))
    }
  })

  it('takes an inbox id as 64 lowercase hex characters only', () => {
    assert.equal(parseInboxId(SDK.inboxId), SDK.inboxId)
    for (const value of [
      SDK.inboxId.toUpperCase(),
      `0x${SDK.inboxId}`,
      SDK.inboxId.slice(1),
      `${SDK.inboxId}0`,
      '',
      7,
      null,
      [SDK.inboxId],
    ]) {
      assert.throws(() => parseInboxId(value), refusal(400, 'invalid_inbox'), String(value))
    }
  })
})
