import { describe, expect, it, jest } from '@jest/globals'
import type { Address } from '@solana/kit'

import type { PayRequest } from '@/features/pay/util/pay-request'

import { addressPaidFor, knownRecipients, pendingPayments, rememberRecipient, sendDrafts } from './pending-payments'

jest.mock('react-native-mmkv', () => {
  const values = new Map<string, string>()
  return {
    createMMKV: () => ({
      getString: (key: string) => values.get(key),
      remove: (key: string) => values.delete(key),
      set: (key: string, value: string) => values.set(key, value),
    }),
  }
})

const PEER = 'inbox-1'
const REQUEST: PayRequest = {
  amount: '5',
  cluster: 'devnet',
  currency: 'USDC',
  handle: 'olena',
  mint: '4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU' as Address,
  proof: '',
  recipient: 'J9X2VCoCdxtF19mMvD6DDyUBd4e451dHCD97VFSSFeCh' as Address,
  reference: 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263' as Address,
  requestId: '7b0c6f4e-2a52-4c1e-9d8c-3f5b0e7a9a11',
}
const PENDING = {
  createdAt: 0,
  lastValidBlockHeight: '100',
  payer: 'J9X2VCoCdxtF19mMvD6DDyUBd4e451dHCD97VFSSFeCh',
  reference: REQUEST.reference,
  requestId: REQUEST.requestId,
}

describe('a transfer to a person, kept across a restart', () => {
  it('comes back only while the wallet may have sent it', () => {
    sendDrafts.set(PEER, REQUEST)
    // Not yet handed to the wallet: nothing to find on the chain, so a fresh form after a restart.
    expect(sendDrafts.waiting(PEER)).toBeUndefined()
    pendingPayments.set(PENDING)
    expect(sendDrafts.waiting(PEER)).toEqual(REQUEST)
    pendingPayments.clear(REQUEST.requestId)
    sendDrafts.clear(PEER)
  })

  it('keeps the signature of a confirmed transfer until its receipt is in the chat', () => {
    sendDrafts.set(PEER, REQUEST)
    pendingPayments.set(PENDING)
    sendDrafts.markSent(PEER, 'sig')
    pendingPayments.clear(REQUEST.requestId)
    // Confirmed: never offered again as a transfer in the wallet, but the receipt still waits.
    expect(sendDrafts.waiting(PEER)).toBeUndefined()
    expect(sendDrafts.get(PEER)).toEqual({ request: REQUEST, signature: 'sig' })
    sendDrafts.clear(PEER)
    expect(sendDrafts.get(PEER)).toBeUndefined()
  })
})

describe('the pair «@name → address» on this phone', () => {
  it('keeps the address the @name was last paid at, whatever the letter case of the @name', () => {
    expect(addressPaidFor('olena_k')).toBeNull()
    rememberRecipient('J9X2VCoCdxtF19mMvD6DDyUBd4e451dHCD97VFSSFeCh', 'Olena_K')
    expect(addressPaidFor('olena_k')).toBe('J9X2VCoCdxtF19mMvD6DDyUBd4e451dHCD97VFSSFeCh')
    rememberRecipient('7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU', 'olena_k')
    expect(addressPaidFor('olena_k')).toBe('7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU')
    expect(knownRecipients()).toEqual([
      'J9X2VCoCdxtF19mMvD6DDyUBd4e451dHCD97VFSSFeCh',
      '7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU',
    ])
  })
})
