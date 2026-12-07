import {
  NotEnoughPracticeSol,
  PracticePaymentMissing,
  PracticePaymentUnchecked,
  WALLET_AUTHORIZATION_FAILED,
  WALLET_NOT_SIGNED,
  WALLET_NOT_SUBMITTED,
  walletErrorCode,
} from '@/features/chats/util/execute-practice-payment'
import { PAY_COPY, type ProblemWords } from '@/features/pay/pay-copy'
import { formatError } from '@/features/wallet/util/format-error'

/**
 * The sentence a payment card shows when paying fails. The person reads plain words; the technical
 * reason goes to the device log only.
 */
export function practicePaymentProblem(error: unknown, words: ProblemWords = PAY_COPY.en.problems): string {
  if (error instanceof NotEnoughPracticeSol) return words === PAY_COPY.en.problems ? error.message : words.feeShortfall
  const missing = error instanceof PracticePaymentMissing
  const unchecked = error instanceof PracticePaymentUnchecked
  const cause = missing || unchecked ? error.walletError : error
  const reason = formatError(cause)
  console.warn(
    'Practice payment failed:',
    missing ? 'not on the network:' : unchecked ? 'network unreachable:' : '',
    reason,
  )
  if (unchecked) return words.unchecked
  const code = walletErrorCode(cause)
  if (code === WALLET_NOT_SIGNED) return words.declined
  if (code === WALLET_AUTHORIZATION_FAILED) return words.notAllowed
  if (code === 'ERROR_WALLET_NOT_FOUND') return words.noWallet
  // Said only after the app checked the network until this payment could no longer arrive.
  const nothingPaid = missing ? words.nothingPaid : ''
  if (code === WALLET_NOT_SUBMITTED) return words.notSent(nothingPaid)
  // The wallet waits for the person, then gives up: the app hears a timeout, not a refusal.
  if (/timed out|timeout/i.test(`${String(code)} ${reason}`)) return words.timedOut(nothingPaid)
  if ((typeof code === 'string' && code.startsWith('ERROR_')) || /cancel|closed|association/i.test(reason))
    return words.closed(nothingPaid)
  return words.failed(missing ? nothingPaid : words.checkInternet)
}

/**
 * The sentence a payment card shows when the wallet has sent the payment but the app could not
 * finish checking it. It never suggests paying again: the payment may still arrive.
 */
export function practiceCheckProblem(error: unknown, words: ProblemWords = PAY_COPY.en.problems): string {
  console.warn('Checking the practice payment failed:', formatError(error))
  return words.checkLater
}
