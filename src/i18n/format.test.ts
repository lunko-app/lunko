import { describe, expect, it } from '@jest/globals'

import { formatChange, formatPercent, formatUsd, groupDigits } from '@/features/market/util/format'
import { formatPrice } from '@/features/market/util/format-price'
import { formatUnits } from '@/features/swap/util/swap-amount'
import { formatSol } from '@/features/wallet/util/format-sol'
import { dayAndMonth, intlMarks, localNumber, numberMarks, WRITTEN_MARKS } from '@/i18n/format'
import { UI_LANGUAGES } from '@/i18n/languages'
import { plural, pluralFormWithoutIntl } from '@/i18n/plural'

// Where the phone's engine lacks a part of Intl, the written CLDR values stand in. These tests keep the written values
// in step with Intl (Node carries full ICU), and keep English and Ukrainian exactly as they were before the other
// languages came.

describe('number marks', () => {
  it('the written marks match Intl for every language', () => {
    for (const language of UI_LANGUAGES) {
      const intl = intlMarks(language)
      expect(intl).not.toBeNull()
      expect({ language, ...WRITTEN_MARKS[language] }).toEqual({ language, ...intl })
    }
  })

  it('groups and marks a number the language’s way', () => {
    expect(localNumber('1234567.5', 'de')).toBe('1.234.567,5')
    expect(localNumber('1234567.5', 'pl')).toBe('1\u00a0234\u00a0567,5')
    expect(localNumber('-1234.5', 'tr')).toBe('−1.234,5')
    expect(numberMarks('pt').decimal).toBe(',')
  })
})

describe('English and Ukrainian stay as they were', () => {
  it('market numbers', () => {
    expect(formatUsd(1234.5, 'en')).toBe('$1.2K')
    expect(groupDigits(1015134, 'en')).toBe('1,015,134')
    expect(groupDigits(1015134, 'uk')).toBe('1\u202f015\u202f134')
    expect(formatPercent(-6.2, 'en')).toBe('-6.2%')
    expect(formatPercent(-6.2, 'uk')).toBe('-6,2\u202f%')
    expect(formatPrice(1234.5, 'uk')).toBe('$1\u202f234,50')
    expect(formatSol(1_234_500_000_000n, 'uk')).toContain(',5 SOL')
  })

  it('other languages take their own marks', () => {
    expect(groupDigits(1015134, 'de')).toBe('1.015.134')
    expect(formatPrice(1234.5, 'fr')).toBe('$1\u202f234,50')
    expect(formatUnits(12_345_678n, 6, 'es')).toBe('12,3456')
    expect(formatChange(6.25, 'tr')).toContain('%')
  })
})

describe('plural forms', () => {
  it('the written rules match Intl.PluralRules', () => {
    const numbers = [...Array.from({ length: 230 }, (_, i) => i), 1001, 1011, 1021, 1.5, 0.5, 2.25]
    for (const language of UI_LANGUAGES) {
      const intl = new Intl.PluralRules(language === 'pt' ? 'pt-BR' : language)
      for (const n of numbers)
        expect({ language, n, form: pluralFormWithoutIntl(language, n) }).toEqual({ language, n, form: intl.select(n) })
    }
  })

  it('picks the form', () => {
    const days = { few: 'дні', many: 'днів', one: 'день', other: 'дня' }
    expect(plural('uk', 1, days)).toBe('день')
    expect(plural('uk', 3, days)).toBe('дні')
    expect(plural('uk', 5, days)).toBe('днів')
    expect(plural('uk', 1.5, days)).toBe('дня')
    expect(plural('id', 5, { other: 'hari' })).toBe('hari')
  })
})

describe('dates', () => {
  it('writes a day and month in the language', () => {
    const date = new Date(2025, 11, 7)
    expect(dayAndMonth('de', date)).toMatch(/7\.\s?Dez/)
    expect(dayAndMonth('fr', date)).toMatch(/7 déc/)
  })
})
