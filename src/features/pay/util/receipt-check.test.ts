import type { Address } from '@solana/kit'
import { describe, expect, it } from '@jest/globals'

import type { ChainTransfer } from './chain-transfer'
import type { PayRequest } from './pay-request'
import { checkReceipt } from './receipt-check'

const PAYER = '3U1ed44gPk8b3foSZhA83whtwmFThHYYii4BkLTw9x4d'
const ME = 'J9X2VCoCdxtF19mMvD6DDyUBd4e451dHCD97VFSSFeCh'
const REFERENCE = '9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM'
const USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v'

const request: PayRequest = {
  amount: '5',
  cluster: 'mainnet-beta',
  currency: 'USDC',
  handle: 'olena',
  mint: USDC as Address,
  proof: 'proof',
  recipient: ME as Address,
  reference: REFERENCE as Address,
  requestId: '6f1c2a34-5b6d-4e7f-8a9b-0c1d2e3f4a5b',
}

const paid: ChainTransfer = {
  accounts: [PAYER, 'token-account-a', 'token-account-b', REFERENCE, USDC],
  amount: 5_000_000n,
  blockTime: 1_765_800_000,
  decimals: 6,
  feePayer: PAYER,
  from: PAYER,
  mint: USDC,
  to: ME,
}

const check = (transfer: ChainTransfer, payerBound: boolean | null = true, against: PayRequest | undefined = request) =>
  checkReceipt({ cluster: 'mainnet-beta', payerBound, request: against, transfer })

describe('an incoming receipt held against the request it answers', () => {
  it('matches when the payer, the amount and the payment reference all match', () => {
    expect(check(paid)).toBe('matches')
    expect(check({ ...paid, amount: 6_000_000n })).toBe('matches')
  })

  it('is not for the request without its payment reference, or on another network', () => {
    expect(check({ ...paid, accounts: paid.accounts.filter((key) => key !== REFERENCE) })).toBe('notForRequest')
    expect(checkReceipt({ cluster: 'devnet', payerBound: true, request, transfer: paid })).toBe('notForRequest')
  })

  it('says the amount is off for less than asked, another token or another recipient', () => {
    expect(check({ ...paid, amount: 4_999_999n })).toBe('amountOff')
    expect(check({ ...paid, mint: null })).toBe('amountOff')
    expect(check({ ...paid, to: PAYER })).toBe('amountOff')
  })

  it('names another payer when the wallet is not bound to the chat’s @name or did not pay its own fee', () => {
    expect(check(paid, false)).toBe('otherPayer')
    expect(check({ ...paid, feePayer: ME })).toBe('otherPayer')
  })

  it('says the payer was not checked when Edge could not answer, and never calls that a match', () => {
    expect(check(paid, null)).toBe('payerUnchecked')
  })

  it('says the receipt was not held against anything when the request is gone from the chat', () => {
    expect(checkReceipt({ cluster: 'mainnet-beta', payerBound: true, request: undefined, transfer: paid })).toBe(
      'noRequest',
    )
  })

  it('puts a wrong reference before a short amount and a short amount before the payer', () => {
    const wrong = { ...paid, accounts: [PAYER], amount: 1n }
    expect(check(wrong, false)).toBe('notForRequest')
    expect(check({ ...paid, amount: 1n }, false)).toBe('amountOff')
  })
})
