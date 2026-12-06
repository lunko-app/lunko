import {
  WALLET_AUTHORIZATION_FAILED,
  WALLET_NOT_SIGNED,
  WALLET_NOT_SUBMITTED,
  walletErrorCode,
} from '@/features/chats/util/execute-practice-payment'
import { formatError } from '@/features/wallet/util/format-error'

import { NotEnoughFunds, PaymentMissing, PaymentUnchecked, UnsupportedToken } from './execute-payment'
import { fromBaseUnits } from './pay-request'

/** The sentence for a shortfall, in the asset the person lacks (GLOSSARY «Error 0x1771»). */
export function notEnoughText(error: NotEnoughFunds): string {
  if (error.currency === 'SOL' && error.balance >= 0n && error.needed - error.balance < 10_000_000n) {
    return 'Not enough SOL for the network fee. Add a little SOL and try again.'
  }
  const has = fromBaseUnits(error.balance, error.decimals)
  const needs = fromBaseUnits(error.needed, error.decimals)
  return `Not enough ${error.currency}: you have ${has}, this payment needs ${needs}.`
}

/**
 * The sentence a Verified Request card shows when paying fails. The person reads plain words; the
 * technical reason goes to the device log only (B-09).
 */
export function paymentProblem(error: unknown): string {
  if (error instanceof NotEnoughFunds) return notEnoughText(error)
  if (error instanceof UnsupportedToken) return 'This app cannot pay in this token.'
  const missing = error instanceof PaymentMissing
  const unchecked = error instanceof PaymentUnchecked
  const cause = missing || unchecked ? error.walletError : error
  const reason = formatError(cause)
  console.warn('Payment failed:', missing ? 'not on the network:' : unchecked ? 'network unreachable:' : '', reason)
  if (unchecked) {
    return 'The app could not check whether the payment went through. Check the internet connection before paying again.'
  }
  const code = walletErrorCode(cause)
  if (code === WALLET_NOT_SIGNED) return 'You declined the payment in your wallet. Nothing was sent.'
  if (code === WALLET_AUTHORIZATION_FAILED) return 'The wallet did not allow the connection. Nothing was sent.'
  if (code === 'ERROR_WALLET_NOT_FOUND') return 'No wallet on this phone can approve the payment.'
  // Said only after the app watched the network until this payment could no longer arrive.
  const nothingPaid = missing ? ' Nothing was paid, so you can try again.' : ''
  if (code === WALLET_NOT_SUBMITTED) return `The wallet could not send the payment.${nothingPaid}`
  if (/timed out|timeout/i.test(`${String(code)} ${reason}`)) return `The wallet did not answer in time.${nothingPaid}`
  if ((typeof code === 'string' && code.startsWith('ERROR_')) || /cancel|closed|association/i.test(reason)) {
    return `The wallet closed before the payment went through.${nothingPaid}`
  }
  return `The payment did not go through.${missing ? nothingPaid : ' Check the internet connection.'}`
}
