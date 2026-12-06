import {
  NotEnoughPracticeSol,
  PracticePaymentMissing,
  PracticePaymentUnchecked,
  WALLET_AUTHORIZATION_FAILED,
  WALLET_NOT_SIGNED,
  WALLET_NOT_SUBMITTED,
  walletErrorCode,
} from '@/features/chats/util/execute-practice-payment'
import { formatError } from '@/features/wallet/util/format-error'

/**
 * The sentence a payment card shows when paying fails. The person reads plain words; the technical
 * reason goes to the device log only.
 */
export function practicePaymentProblem(error: unknown): string {
  if (error instanceof NotEnoughPracticeSol) return error.message
  const missing = error instanceof PracticePaymentMissing
  const unchecked = error instanceof PracticePaymentUnchecked
  const cause = missing || unchecked ? error.walletError : error
  const reason = formatError(cause)
  console.warn(
    'Practice payment failed:',
    missing ? 'not on the network:' : unchecked ? 'network unreachable:' : '',
    reason,
  )
  if (unchecked)
    return 'The app could not check whether the payment went through. Check the internet connection before paying again.'
  const code = walletErrorCode(cause)
  if (code === WALLET_NOT_SIGNED) return 'You declined the payment in your wallet. Nothing was sent.'
  if (code === WALLET_AUTHORIZATION_FAILED) return 'The wallet did not allow the connection. Nothing was sent.'
  if (code === 'ERROR_WALLET_NOT_FOUND') return 'No wallet on this phone can approve the payment.'
  // Said only after the app checked the network until this payment could no longer arrive.
  const nothingPaid = missing ? ' Nothing was paid, so you can try again.' : ''
  if (code === WALLET_NOT_SUBMITTED) return `The wallet could not send the payment.${nothingPaid}`
  // The wallet waits for the person, then gives up: the app hears a timeout, not a refusal.
  if (/timed out|timeout/i.test(`${String(code)} ${reason}`)) return `The wallet did not answer in time.${nothingPaid}`
  if ((typeof code === 'string' && code.startsWith('ERROR_')) || /cancel|closed|association/i.test(reason))
    return `The wallet closed before the payment went through.${nothingPaid}`
  return `The payment did not go through.${missing ? nothingPaid : ' Check the internet connection.'}`
}

/**
 * The sentence a payment card shows when the wallet has sent the payment but the app could not
 * finish checking it. It never suggests paying again: the payment may still arrive.
 */
export function practiceCheckProblem(error: unknown): string {
  console.warn('Checking the practice payment failed:', formatError(error))
  return 'The wallet sent the payment, but the app could not check it yet. Check again in a minute.'
}
