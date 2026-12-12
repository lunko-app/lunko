import { describe, expect, it } from '@jest/globals'

import { WALLET_AUTHORIZATION_FAILED, WALLET_NOT_SIGNED } from '@/features/chats/util/execute-practice-payment'
import { EXPIRY_MARGIN_BLOCKS } from '@/features/pay/util/execute-payment'

import { checkEarlierChannelPayment, payButtonFor, walletSentNothing } from './channel-pay-attempt'

function walletError(code: number | string): Error {
  return Object.assign(new Error('wallet said no'), { code })
}

describe('one channel payment, never two', () => {
  it('turns the pay button off from the first tap until the outcome is known', () => {
    expect(payButtonFor({ step: 'ready' })).toEqual({ action: 'pay', disabled: false })
    expect(payButtonFor({ step: 'busy' })).toEqual({ action: 'none', disabled: true })
    expect(payButtonFor({ signature: 'sig', step: 'paid' })).toEqual({ action: 'none', disabled: true })
    // An unknown outcome is checked on the chain; the wallet is not opened again.
    expect(payButtonFor({ lastValidBlockHeight: 10n, payer: 'payer', step: 'unknown' })).toEqual({
      action: 'check',
      disabled: false,
    })
  })

  it('lets the person pay again only after a refusal that sent nothing', () => {
    expect(walletSentNothing(walletError(WALLET_NOT_SIGNED))).toBe(true)
    expect(walletSentNothing(walletError(WALLET_AUTHORIZATION_FAILED))).toBe(true)
    expect(walletSentNothing(walletError('ERROR_WALLET_NOT_FOUND'))).toBe(true)
    // A timeout or a closed session may have reached the network.
    expect(walletSentNothing(new Error('timed out'))).toBe(false)
    expect(walletSentNothing(walletError('ERROR_SESSION_CLOSED'))).toBe(false)
  })

  it('finds an earlier payment by its reference and reports it paid', async () => {
    const verdict = await checkEarlierChannelPayment({
      blockHeight: async () => 5n,
      findByReference: async () => 'found-signature',
      lastValidBlockHeight: 100n,
    })
    expect(verdict).toEqual({ kind: 'paid', signature: 'found-signature' })
  })

  it('allows another payment only once the earlier one can no longer land', async () => {
    const stillPossible = await checkEarlierChannelPayment({
      blockHeight: async () => 100n + EXPIRY_MARGIN_BLOCKS,
      findByReference: async () => null,
      lastValidBlockHeight: 100n,
    })
    expect(stillPossible).toEqual({ kind: 'unknown' })

    const expired = await checkEarlierChannelPayment({
      blockHeight: async () => 101n + EXPIRY_MARGIN_BLOCKS,
      findByReference: async () => null,
      lastValidBlockHeight: 100n,
    })
    expect(expired).toEqual({ kind: 'not-paid' })
  })

  it('reads the height before the look-up, so a payment landing in between is never missed', async () => {
    const order: string[] = []
    await checkEarlierChannelPayment({
      blockHeight: async () => {
        order.push('height')
        return 0n
      },
      findByReference: async () => {
        order.push('lookup')
        return null
      },
      lastValidBlockHeight: 100n,
    })
    expect(order).toEqual(['height', 'lookup'])
  })

  it('keeps the outcome unknown when the network cannot be reached or the payment height is unknown', async () => {
    const offline = await checkEarlierChannelPayment({
      blockHeight: async () => {
        throw new Error('offline')
      },
      findByReference: async () => null,
      lastValidBlockHeight: 100n,
    })
    expect(offline).toEqual({ kind: 'unknown' })

    const noHeight = await checkEarlierChannelPayment({
      blockHeight: async () => 10_000n,
      findByReference: async () => null,
      lastValidBlockHeight: null,
    })
    expect(noHeight).toEqual({ kind: 'unknown' })
  })
})
