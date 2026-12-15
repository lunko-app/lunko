import {
  WALLET_AUTHORIZATION_FAILED,
  WALLET_NOT_SIGNED,
  WALLET_NOT_SUBMITTED,
  walletErrorCode,
} from '@/features/chats/util/execute-practice-payment'
import { WrongNetwork } from '@/features/cluster/data-access/genesis'
import { formatTokenAmount, PAY_COPY, type ProblemWords } from '@/features/pay/pay-copy'
import { formatError } from '@/features/wallet/util/format-error'
import type { UiLanguage } from '@/i18n/language'

import {
  NotEnoughFunds,
  PaymentMissing,
  PaymentUnchecked,
  UnsupportedToken,
  walletNeverConnected,
} from './execute-payment'
import { fromBaseUnits } from './pay-request'

/**
 * The sentence for a shortfall, in the asset the person lacks. Both amounts are written as the card
 * writes its own amount in `lang` ("0,310603" and "1.500" in German), never as raw "0.310603".
 */
export function notEnoughText(
  error: NotEnoughFunds,
  words: ProblemWords = PAY_COPY.en.problems,
  lang: UiLanguage = 'en',
): string {
  if (error.currency === 'SOL' && error.balance >= 0n && error.needed - error.balance < 10_000_000n) {
    return words.feeShortfall
  }
  const has = formatTokenAmount(fromBaseUnits(error.balance, error.decimals), lang)
  const needs = formatTokenAmount(fromBaseUnits(error.needed, error.decimals), lang)
  return words.shortfall(error.currency, has, needs)
}

/**
 * The sentence a Verified Request card shows when paying fails. The person reads plain words; the
 * technical reason goes to the device log only.
 */
export function paymentProblem(
  error: unknown,
  words: ProblemWords = PAY_COPY.en.problems,
  lang: UiLanguage = 'en',
): string {
  if (error instanceof NotEnoughFunds) return notEnoughText(error, words, lang)
  if (error instanceof UnsupportedToken) return words.unsupportedToken
  if (error instanceof WrongNetwork) return words.wrongNetwork
  const missing = error instanceof PaymentMissing
  const unchecked = error instanceof PaymentUnchecked
  const cause = missing || unchecked ? error.walletError : error
  const reason = formatError(cause)
  console.warn('Payment failed:', missing ? 'not on the network:' : unchecked ? 'network unreachable:' : '', reason)
  if (unchecked) return words.unchecked
  if (walletNeverConnected(cause)) return words.noConnection
  const code = walletErrorCode(cause)
  if (code === WALLET_NOT_SIGNED) return words.declined
  if (code === WALLET_AUTHORIZATION_FAILED) return words.notAllowed
  if (code === 'ERROR_WALLET_NOT_FOUND') return words.noWallet
  // Said only after the app watched the network until this payment could no longer arrive.
  const nothingPaid = missing ? words.nothingPaid : ''
  if (code === WALLET_NOT_SUBMITTED) return words.notSent(nothingPaid)
  if (/timed out|timeout/i.test(`${String(code)} ${reason}`)) return words.timedOut(nothingPaid)
  if ((typeof code === 'string' && code.startsWith('ERROR_')) || /cancel|closed|association/i.test(reason)) {
    return words.closed(nothingPaid)
  }
  return words.failed(missing ? nothingPaid : words.checkInternet)
}
