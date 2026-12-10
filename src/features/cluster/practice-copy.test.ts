import { describe, expect, it, jest } from '@jest/globals'

import { PAY_COPY } from '@/features/pay/pay-copy'
import { SETTINGS_COPY } from '@/features/settings/settings-copy'
import { SWAP_COPY } from '@/features/swap/swap-copy'
import { MONEY_COPY } from '@/features/wallet/money-copy'
import { copyIn, type SourceLanguage, UI_LANGUAGES } from '@/i18n/language'

import { PRACTICE_VAULT_COPY } from '../../../modules/practice-vault/practice-vault-copy'

// The account store reads the phone's storage; these tests need only the dictionaries.
jest.mock('@/features/account/data-access/account-store', () => ({ useReaderLanguage: () => 'en' }))

// A line that a person cannot get past on this money has the one-tap switch right under it (S-15),
// so it names the switch and never sends anyone round through the Menu or a setting (B-09: an error
// says what to do). The wallet's network name stands only in the steps under the (i) (C-132).

const SOURCE_LANGUAGES = Object.keys(MONEY_COPY) as (keyof typeof MONEY_COPY)[]

// The word each interface language used for the settings these lines once sent people to.
const SETTINGS_WORD =
  /settings|налаштуван|настройк|ustawieni|nustatym|iestatījum|seade|einstellungen|paramètres|ajustes|configurações|ayarlar|pengaturan|cài đặt/i

function strings(copy: object): string[] {
  return Object.values(copy).flatMap((value: unknown) =>
    typeof value === 'string' ? [value] : value && typeof value === 'object' ? strings(value) : [],
  )
}

describe('practice money copy', () => {
  it.each(SOURCE_LANGUAGES)('%s: the lines above the one-tap switch name it', (lang) => {
    const pay = PAY_COPY[lang]
    const money = MONEY_COPY[lang]
    const vault = PRACTICE_VAULT_COPY[lang].problem.network
    for (const line of [
      pay.practiceOnly,
      pay.switchToPractice,
      pay.wrongNetworkPractice,
      money.practiceTurnOn,
      vault,
    ]) {
      expect(line).toContain(money.practice)
    }
  })

  it.each(UI_LANGUAGES)('%s: the lines above the one-tap switch send nobody to the Menu or a setting', (lang) => {
    const pay = copyIn(PAY_COPY, lang)
    const menu = copyIn(SETTINGS_COPY, lang).title.toLowerCase()
    for (const line of [pay.practiceOnly, pay.switchToPractice, pay.wrongNetworkPractice, pay.wrongNetworkReal]) {
      expect(line).not.toMatch(SETTINGS_WORD)
      expect(line.toLowerCase()).not.toContain(menu)
    }
  })

  it.each(UI_LANGUAGES)('%s: the network name stands only under the switch’s (i)', (lang) => {
    const steps = copyIn(MONEY_COPY, lang).practiceSteps
    expect(steps).toContain('Devnet')
    const dictionaries: Record<SourceLanguage, object>[] = [MONEY_COPY, PAY_COPY, SWAP_COPY, SETTINGS_COPY]
    const elsewhere = dictionaries.flatMap((copy) => strings(copyIn(copy, lang))).filter((line) => line !== steps)
    for (const line of elsewhere) expect(line).not.toMatch(/devnet/i)
  })
})
