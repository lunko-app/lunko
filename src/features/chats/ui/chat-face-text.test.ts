import { describe, expect, it, jest } from '@jest/globals'

import { CHATS_COPY } from '@/features/chats/chats-copy'
import { MARKET_COPY } from '@/features/market/market-copy'
import { copyIn, UI_LANGUAGES, type UiLanguage } from '@/i18n/language'

// The account store reads the phone's storage; this test needs only the dictionaries.
jest.mock('@/features/account/data-access/account-store', () => ({ useReaderLanguage: () => 'en' }))

// Less text in a chat (owner, 10.12): one fact once, the explanation under (i). The card's footer no longer adds
// "Risk signals, not a verdict" to "as of": that sentence opens the (i) text of the signals in every language.
const NOT_VERDICT: Record<UiLanguage, string> = {
  de: 'Risikosignale, kein Urteil',
  en: 'Risk signals, not a verdict',
  es: 'Señales de riesgo, no un veredicto',
  et: 'Riskisignaalid, mitte otsus',
  fr: 'Des signaux de risque, pas un verdict',
  id: 'Sinyal risiko, bukan vonis',
  lt: 'Rizikos signalai, o ne nuosprendis',
  lv: 'Riska signāli, nevis spriedums',
  pl: 'Sygnały ryzyka, a nie werdykt',
  pt: 'Sinais de risco, não um veredito',
  ru: 'Сигналы риска, а не приговор',
  tr: 'Risk sinyalleri, hüküm değil',
  uk: 'Сигнали ризику, а не вирок',
  vi: 'Tín hiệu rủi ro, không phải phán quyết',
}

describe('less text on the Living Card', () => {
  it.each(UI_LANGUAGES)('%s: "not a verdict" sits under (i) of the signals, not on the face', (lang) => {
    const copy = copyIn(MARKET_COPY, lang)
    expect(copy.signalsBody.toLowerCase()).toContain(NOT_VERDICT[lang].toLowerCase())
    expect(copy).not.toHaveProperty('notVerdict')
    expect(copy.asOf('14:58')).not.toContain(NOT_VERDICT[lang])
  })
})

describe('one line under a translation', () => {
  it.each(UI_LANGUAGES)('%s: the tap on Google\'s mark opens what "translated on this phone" means', (lang) => {
    const copy = copyIn(CHATS_COPY, lang)
    // The sheet: a title and the explanation that the message never leaves the phone.
    expect(copy.translationInfoTitle.trim()).not.toBe('')
    expect(copy.translationInfo.trim()).not.toBe('')
    // The mark is read out by a screen reader as "translated on this phone"; "Original" stays a word on the line.
    expect(copy.translated.trim()).not.toBe('')
    expect(copy.showOriginal.trim()).not.toBe('')
    if (lang !== 'en') expect(copy.translationInfo).not.toBe(CHATS_COPY.en.translationInfo)
  })
})
