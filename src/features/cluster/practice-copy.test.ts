import { describe, expect, it, jest } from '@jest/globals'

import { PAY_COPY } from '@/features/pay/pay-copy'
import { SETTINGS_COPY } from '@/features/settings/settings-copy'
import { SWAP_COPY } from '@/features/swap/swap-copy'
import { MONEY_COPY } from '@/features/wallet/money-copy'
import { copyIn, type SourceLanguage, UI_LANGUAGES, type UiLanguage } from '@/i18n/language'

import { PRACTICE_VAULT_COPY } from '../../../modules/practice-vault/practice-vault-copy'

// The account store reads the phone's storage; these tests need only the dictionaries.
jest.mock('@/features/account/data-access/account-store', () => ({ useReaderLanguage: () => 'en' }))

// A line that a person cannot get past on this money has the one-tap switch right under it (S-15).
// The line states the one fact and the button carries the action, so the line never repeats it and
// never sends anyone round through the Menu or a setting (B-09, C-135: less text on every screen).
// The wallet's network name stands only in the steps under the (i) (C-132).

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

// The lines that stand right above a one-tap switch: a request, a receipt and a Verified Request on
// the other money, and a swap on practice money.
function linesAboveTheSwitch(lang: UiLanguage): string[] {
  const pay = copyIn(PAY_COPY, lang)
  return [
    pay.practiceOnly,
    pay.switchToPractice,
    pay.wrongNetworkPractice,
    pay.wrongNetworkReal,
    copyIn(SWAP_COPY, lang).practice,
  ]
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

  it.each(UI_LANGUAGES)('%s: each line above a one-tap switch states one fact and leaves the action to it', (lang) => {
    for (const line of linesAboveTheSwitch(lang)) {
      expect(line).not.toMatch(BUTTON_VERB[lang])
      expect(sentences(line)).toBe(1)
    }
  })

  it.each(SOURCE_LANGUAGES)('%s: the practice vault line states one fact and leaves the action to it', (lang) => {
    const line = PRACTICE_VAULT_COPY[lang].problem.network
    expect(line).not.toMatch(BUTTON_VERB[lang])
    expect(sentences(line)).toBe(1)
  })

  it.each(UI_LANGUAGES)('%s: the lines above the one-tap switch send nobody to the Menu or a setting', (lang) => {
    const menu = copyIn(SETTINGS_COPY, lang).title.toLowerCase()
    for (const line of linesAboveTheSwitch(lang)) {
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
