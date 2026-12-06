import { describe, expect, it } from '@jest/globals'
import { type Address, generateKeyPair, getAddressFromPublicKey, getBase58Decoder, signBytes } from '@solana/kit'

import {
  fromBaseUnits,
  isExpired,
  newReference,
  newRequestId,
  parsePayRequest,
  type PayRequest,
  type PayRequestFields,
  payRequestLink,
  proofText,
  solanaPayUrl,
  toBaseUnits,
} from './pay-request'
import { verifyRequestProof } from './verify-pay-request'

const USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v' as Address

async function signedRequest(overrides: Partial<PayRequestFields> = {}) {
  const keys = await generateKeyPair()
  const recipient = await getAddressFromPublicKey(keys.publicKey)
  const fields: PayRequestFields = {
    amount: '5',
    cluster: 'mainnet-beta',
    currency: 'USDC',
    expiresAt: '2026-12-07T10:00:00.000Z',
    handle: 'mia_demo',
    mint: USDC,
    recipient,
    reference: newReference(),
    requestId: newRequestId(),
    ...overrides,
  }
  const signature = await signBytes(keys.privateKey, new TextEncoder().encode(proofText(fields)))
  return { ...fields, proof: getBase58Decoder().decode(signature) } as PayRequest
}

function reparse(link: string) {
  const match = /^lunko:\/\/request\/(solana|solana-devnet)\/([^?]+)\?(.*)$/.exec(link)
  if (!match) return null
  const query = new Map(match[3]!.split('&').map((pair) => pair.split('=') as [string, string]))
  return parsePayRequest(match[1] as 'solana' | 'solana-devnet', match[2]!, query)
}

describe('Verified request', () => {
  it('survives the trip through a chat link and keeps a valid proof', async () => {
    const request = await signedRequest()
    const parsed = reparse(payRequestLink(request))
    expect(parsed).toEqual(request)
    expect(await verifyRequestProof(parsed as PayRequest)).toBe(true)
  })

  it('fails the proof when any signed field changes', async () => {
    const request = await signedRequest()
    const other = await signedRequest()
    expect(await verifyRequestProof({ ...request, amount: '50' })).toBe(false)
    expect(await verifyRequestProof({ ...request, recipient: other.recipient })).toBe(false)
    expect(await verifyRequestProof({ ...request, handle: 'someone_else' })).toBe(false)
    expect(await verifyRequestProof({ ...request, proof: other.proof })).toBe(false)
  })

  it('carries SOL without a mint and refuses SKR outside real money', async () => {
    const sol = await signedRequest({ amount: '0.001', cluster: 'devnet', currency: 'SOL', mint: null })
    expect(reparse(payRequestLink(sol))).toEqual(sol)
    const skr = await signedRequest({ cluster: 'devnet', currency: 'SKR', mint: USDC })
    // The currency must match its mint on that network: "5 USDC" with another token's mint is refused.
    const disguised = await signedRequest({ mint: 'SKRbvo6Gf7GondiT3BbTfuRDPqLWei4j2Qy2NPGZhW3' as Address })
    expect(reparse(payRequestLink(disguised))).toBeNull()
    const devnetUsdc = await signedRequest({ cluster: 'devnet', mint: USDC })
    expect(reparse(payRequestLink(devnetUsdc))).toBeNull()
    expect(reparse(payRequestLink(skr))).toBeNull()
  })

  it('derives a Solana Pay transfer request without a memo', async () => {
    const request = await signedRequest()
    const url = solanaPayUrl(request)
    expect(url).toBe(
      `solana:${request.recipient}?amount=5&spl-token=${USDC}&reference=${request.reference}&label=%40mia_demo`,
    )
    expect(url).not.toContain('memo')
  })

  it('converts token amounts exactly', () => {
    expect(toBaseUnits('5', 6)).toBe(5_000_000n)
    expect(toBaseUnits('0.001', 9)).toBe(1_000_000n)
    expect(toBaseUnits('0.0000001', 6)).toBeNull()
    expect(toBaseUnits('0', 6)).toBeNull()
    expect(toBaseUnits('-1', 6)).toBeNull()
    expect(toBaseUnits('1e3', 6)).toBeNull()
    expect(fromBaseUnits(5_000_000n, 6)).toBe('5')
    expect(fromBaseUnits(1_500_000n, 9)).toBe('0.0015')
  })

  it('knows when a request has expired', async () => {
    const request = await signedRequest()
    expect(isExpired(request, Date.parse('2026-12-07T09:59:59Z'))).toBe(false)
    expect(isExpired(request, Date.parse('2026-12-07T10:00:00Z'))).toBe(true)
  })
})
