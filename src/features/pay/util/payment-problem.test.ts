import { describe, expect, it, jest } from '@jest/globals'

import { PAY_COPY } from '@/features/pay/pay-copy'
import { copyIn } from '@/i18n/language'

import { NotEnoughFunds } from './execute-payment'
import { notEnoughText, paymentProblem } from './payment-problem'

jest.mock('@/features/cluster/data-access/create-solana-client', () => ({}))

// 0.310603 USDC on hand, 1 500 USDC asked. The shortfall line writes both amounts as the card above it
// writes its own amount, in the reader's language: never the raw "0.310603" and "1500", which a German
// reader takes for 310 603 and which does not match the "1.500 USDC" on the card.
const shortfall = new NotEnoughFunds('USDC', 310_603n, 1_500_000_000n, 6)
const GERMAN = 'Nicht genug USDC: Du hast 0,310603, diese Zahlung braucht 1.500.'
// Ukrainian groups thousands with a narrow no-break space (U+202F), as the card does.
const UKRAINIAN = 'Не вистачає USDC: є 0,310603, потрібно 1\u202f500.'

describe('the shortfall line', () => {
  it('writes German amounts with the German marks', () => {
    expect(notEnoughText(shortfall, copyIn(PAY_COPY, 'de').problems, 'de')).toBe(GERMAN)
  })

  it('writes Ukrainian amounts with the Ukrainian marks', () => {
    expect(notEnoughText(shortfall, PAY_COPY.uk.problems, 'uk')).toBe(UKRAINIAN)
  })

  it('keeps the language when the payment itself fails for want of funds', () => {
    expect(paymentProblem(shortfall, copyIn(PAY_COPY, 'de').problems, 'de')).toBe(GERMAN)
    expect(paymentProblem(shortfall, PAY_COPY.uk.problems, 'uk')).toBe(UKRAINIAN)
  })

  it('still names only the fee when SOL falls short by less than 0.01', () => {
    const fee = new NotEnoughFunds('SOL', 1_000_000n, 5_000_000n, 9)
    expect(notEnoughText(fee, PAY_COPY.uk.problems, 'uk')).toBe(PAY_COPY.uk.problems.feeShortfall)
  })
})
