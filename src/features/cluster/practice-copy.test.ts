import { describe, expect, it, jest } from '@jest/globals'

import { PAY_COPY } from '@/features/pay/pay-copy'
import { SETTINGS_COPY } from '@/features/settings/settings-copy'
import { SWAP_COPY } from '@/features/swap/swap-copy'
import { MONEY_COPY } from '@/features/wallet/money-copy'
import { copyIn, type SourceLanguage, UI_LANGUAGES, type UiLanguage } from '@/i18n/language'

import { PRACTICE_VAULT_COPY } from '../../../modules/practice-vault/practice-vault-copy'

// The account store reads the phone's storage; these tests need only the dictionaries.
jest.mock('@/features/account/data-access/account-store', () => ({ useReaderLanguage: () => 'en' }))

// Where a person cannot go on with this money, the one-tap switch carries the action (S-15). One fact
// is said once: the card or the tag already names the money, so the reason a switch to real money
// needs waits under the (i) beside it, one short fact that never repeats the button and never sends
// anyone round through the Menu or a setting (B-09, C-135: less text on every screen). The wallet's
// network name stands only in the steps under the (i) (C-132).

const SOURCE_LANGUAGES = Object.keys(MONEY_COPY) as (keyof typeof MONEY_COPY)[]

// The word each interface language used for the settings these lines once sent people to.
const SETTINGS_WORD =
  /settings|налаштуван|настройк|ustawieni|nustatym|iestatījum|seade|einstellungen|paramètres|ajustes|configurações|ayarlar|pengaturan|cài đặt/i

// The verbs of the two one-tap buttons, "Turn on Practice money" and "Switch to real money", in every
// interface language, in the button's form and the form a sentence would ask with.
const BUTTON_VERB: Record<UiLanguage, RegExp> = {
  de: /schalt|wechs/iu,
  en: /turn on|switch to/iu,
  es: /activ|pasa/iu,
  et: /lülita|mine üle/iu,
  fr: /activ|passe/iu,
  id: /aktif|beralih/iu,
  lt: /įjung|įjunk|perei/iu,
  lv: /ieslē|pārej|pāriet/iu,
  pl: /włącz|przejdź/iu,
  pt: /ativ|mud[ae]/iu,
  ru: /включ|перей[тд]/iu,
  tr: /parasını aç|açın|açık|paraya geç|geçin/iu,
  uk: /увімкн|перей[тд]|скориста/iu,
  vi: /bật|chuyển sang/iu,
}

function strings(copy: object): string[] {
  return Object.values(copy).flatMap((value: unknown) =>
    typeof value === 'string' ? [value] : value && typeof value === 'object' ? strings(value) : [],
  )
}

// The reasons under the (i) beside "Switch to real money": a Verified Request in real money, and a
// swap on practice money.
function reasonsBesideTheSwitch(lang: UiLanguage): string[] {
  return [copyIn(PAY_COPY, lang).wrongNetworkReal, copyIn(SWAP_COPY, lang).practice]
}

function sentences(line: string): number {
  return line
    .trim()
    .replace(/[.!]$/, '')
    .split(/[.!?]\s/).length
}

describe('practice money copy', () => {
  it.each(UI_LANGUAGES)('%s: the verbs stand for the two one-tap buttons', (lang) => {
    const money = copyIn(MONEY_COPY, lang)
    expect(money.practiceTurnOn).toMatch(BUTTON_VERB[lang])
    expect(money.realConfirm).toMatch(BUTTON_VERB[lang])
  })

  it.each(UI_LANGUAGES)(
    '%s: each reason beside a one-tap switch states one fact and leaves the action to it',
    (lang) => {
      for (const line of reasonsBesideTheSwitch(lang)) {
        expect(line).not.toMatch(BUTTON_VERB[lang])
        expect(sentences(line)).toBe(1)
      }
    },
  )

  it.each(SOURCE_LANGUAGES)('%s: the practice vault line states one fact and leaves the action to it', (lang) => {
    const line = PRACTICE_VAULT_COPY[lang].problem.network
    expect(line).not.toMatch(BUTTON_VERB[lang])
    expect(sentences(line)).toBe(1)
  })

  it.each(UI_LANGUAGES)('%s: the reasons beside the one-tap switch send nobody to the Menu or a setting', (lang) => {
    const menu = copyIn(SETTINGS_COPY, lang).title.toLowerCase()
    for (const line of reasonsBesideTheSwitch(lang)) {
      expect(line).not.toMatch(SETTINGS_WORD)
      expect(line.toLowerCase()).not.toContain(menu)
    }
  })

  it.each(UI_LANGUAGES)(
    '%s: the switch row says only that Practice money is on; the wallet waits under (i)',
    (lang) => {
      const line = copyIn(MONEY_COPY, lang).practiceOnHint
      expect(sentences(line)).toBe(1)
      expect(line.length).toBeLessThanOrEqual(16)
    },
  )

  it.each(UI_LANGUAGES)('%s: a card says "no real value" in one sentence under its (i)', (lang) => {
    const pay = copyIn(PAY_COPY, lang)
    expect(sentences(pay.practiceValue)).toBe(1)
    expect(pay.practiceShort).not.toContain('·')
  })

  it.each(UI_LANGUAGES)('%s: the swap says it is public in one short line, the full sentence under (i)', (lang) => {
    const swap = copyIn(SWAP_COPY, lang)
    expect(sentences(swap.publicShort)).toBe(1)
    expect(swap.publicShort.length).toBeLessThan(swap.publicLine.length / 1.5)
    expect(swap.publicShort).toContain('Solana')
  })

  it.each(UI_LANGUAGES)('%s: the network name stands only under the switch’s (i)', (lang) => {
    const steps = copyIn(MONEY_COPY, lang).practiceSteps
    expect(steps).toContain('Devnet')
    const dictionaries: Record<SourceLanguage, object>[] = [MONEY_COPY, PAY_COPY, SWAP_COPY, SETTINGS_COPY]
    const elsewhere = dictionaries.flatMap((copy) => strings(copyIn(copy, lang))).filter((line) => line !== steps)
    for (const line of elsewhere) expect(line).not.toMatch(/devnet/i)
  })
})
