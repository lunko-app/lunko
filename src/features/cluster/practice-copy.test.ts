import { describe, expect, it } from '@jest/globals'

import { PAY_COPY } from '@/features/pay/pay-copy'
import { SETTINGS_COPY } from '@/features/settings/settings-copy'
import { SWAP_COPY } from '@/features/swap/swap-copy'
import { MONEY_COPY } from '@/features/wallet/money-copy'

// A line that a person cannot get past on this money has the one-tap switch right under it (S-15),
// so it names the switch and never sends anyone round through the Menu or a setting (B-09: an error
// says what to do). The wallet's network name stands only in the steps under the (i) (C-132).

const LANGUAGES = Object.keys(MONEY_COPY) as (keyof typeof MONEY_COPY)[]

function strings(copy: object): string[] {
  return Object.values(copy).flatMap((value: unknown) =>
    typeof value === 'string' ? [value] : value && typeof value === 'object' ? strings(value) : [],
  )
}

describe('practice money copy', () => {
  it.each(LANGUAGES)('%s: the lines above the one-tap switch name it and send nobody elsewhere', (lang) => {
    const pay = PAY_COPY[lang]
    const money = MONEY_COPY[lang]
    for (const line of [pay.practiceOnly, pay.switchToPractice, pay.wrongNetworkPractice, money.practiceTurnOn]) {
      expect(line).toContain(money.practice)
    }
    for (const line of [pay.practiceOnly, pay.switchToPractice, pay.wrongNetworkPractice, pay.wrongNetworkReal]) {
      expect(line).not.toMatch(/settings|menu|налаштуван|меню/i)
    }
  })

  it.each(LANGUAGES)('%s: the network name stands only under the switch’s (i)', (lang) => {
    expect(MONEY_COPY[lang].practiceSteps).toContain('Devnet')
    const elsewhere = [MONEY_COPY, PAY_COPY, SWAP_COPY, SETTINGS_COPY]
      .flatMap((copy) => strings(copy[lang]))
      .filter((line) => line !== MONEY_COPY[lang].practiceSteps)
    for (const line of elsewhere) expect(line).not.toMatch(/devnet/i)
  })
})
