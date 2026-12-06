import { describe, expect, it } from '@jest/globals'
import { generateKeyPairSync } from 'node:crypto'

import { parseChatLink } from '@/features/chats/util/chat-links'

import { base58, newRequest, paysRequest, requestLink, toBaseUnits } from '../../../../server/xmtp/pay-request'
import { verifyRequestProof } from './verify-pay-request'

// The contract between Mia's server and the app: a request she signs is read and verified here.

function miaWallet() {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519')
  const raw = publicKey.export({ format: 'der', type: 'spki' }).subarray(-32)
  return { address: base58(new Uint8Array(raw)), privateKey }
}

describe("Mia's Verified Requests in the app", () => {
  it.each([
    ['devnet', 'SOL', '0.001'],
    ['devnet', 'USDC', '0.1'],
    ['mainnet-beta', 'USDC', '0.1'],
  ] as const)('reads and verifies a %s %s request', async (cluster, currency, amount) => {
    const wallet = miaWallet()
    const fields = newRequest({
      amount,
      cluster,
      currency,
      expiresAt: '2026-12-07T10:00:00.000Z',
      handle: 'mia_demo',
      recipient: wallet.address,
    })
    const link = parseChatLink(requestLink(fields, wallet.privateKey))
    expect(link?.kind).toBe('verified-request')
    if (link?.kind !== 'verified-request') return
    expect(link.request).toMatchObject({ amount, cluster, currency, handle: 'mia_demo', recipient: wallet.address })
    expect(await verifyRequestProof(link.request)).toBe(true)
    // Another wallet's signature over the same fields does not pass.
    const forged = parseChatLink(requestLink(fields, miaWallet().privateKey))
    expect(forged?.kind === 'verified-request' && (await verifyRequestProof(forged.request))).toBe(false)
  })

  it("checks a payment against Mia's request: recipient, asset, amount and reference", () => {
    const wallet = miaWallet()
    const request = newRequest({
      amount: '0.1',
      cluster: 'devnet',
      currency: 'USDC',
      handle: 'mia_demo',
      recipient: wallet.address,
    })
    const units = toBaseUnits('0.1', 6)
    const payment = (amount: string, keys: string[] = ['Payer', 'PayerAta', 'MiaAta', request.reference]) => ({
      meta: { err: null, postTokenBalances: [{ accountIndex: 2, owner: wallet.address }] },
      transaction: {
        message: {
          accountKeys: keys,
          instructions: [
            {
              parsed: {
                info: { destination: 'MiaAta', mint: request.mint, tokenAmount: { amount } },
                type: 'transferChecked',
              },
              program: 'spl-token',
            },
          ],
        },
      },
    })
    expect(units).toBe(100_000n)
    expect(paysRequest(payment('100000'), request, units)).toBe(true)
    expect(paysRequest(payment('99999'), request, units)).toBe(false)
    expect(paysRequest(payment('100000', ['Payer', 'PayerAta', 'MiaAta']), request, units)).toBe(false)
  })
})
