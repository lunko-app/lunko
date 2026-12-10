import { describe, expect, it } from '@jest/globals'

import { PAY_COPY } from '@/features/pay/pay-copy'
import { SETTINGS_COPY } from '@/features/settings/settings-copy'
import { SWAP_COPY } from '@/features/swap/swap-copy'
import { MONEY_COPY } from '@/features/wallet/money-copy'

// Every line that sends a person to Practice money names the switch by its title and the tab it is
// on, so the way there is the way it reads (B-09: an error says what to do). The wallet's network
// name stands only in the steps under the switch's (i) (C-132).

const LANGUAGES = Object.keys(MONEY_COPY) as (keyof typeof MONEY_COPY)[]

function strings(copy: object): string[] {
  return Object.values(copy).flatMap((value: unknown) =>
    typeof value === 'string' ? [value] : value && typeof value === 'object' ? strings(value) : [],
  )
}

describe('practice money copy', () => {
  it.each(LANGUAGES)('%s: the lines that need the switch name it and the Menu', (lang) => {
    const pay = PAY_COPY[lang]
    const lines = [pay.practiceOnly, pay.switchToPractice, pay.wrongNetworkPractice, pay.wrongNetworkReal]
    for (const line of [...lines, SWAP_COPY[lang].practice]) {
      expect(line).toContain(MONEY_COPY[lang].practice)
      expect(line).toContain(SETTINGS_COPY[lang].title)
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
