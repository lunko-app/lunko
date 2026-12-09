import { LANGUAGE_TAG, type UiLanguage } from '@/i18n/languages'

// Plural forms by the language's own rules: Intl.PluralRules with the language tag. Where the
// engine has no Intl.PluralRules, the same CLDR rules for the interface languages are written out
// below, so a count never reads "1 days" or "5 дня".

export type PluralForm = 'zero' | 'one' | 'two' | 'few' | 'many' | 'other'
export type PluralForms = Partial<Record<PluralForm, string>> & { other: string }

const rules = new Map<UiLanguage, (n: number) => PluralForm>()

function cldr(language: UiLanguage, n: number): PluralForm {
  const whole = Number.isInteger(n)
  const i = Math.floor(Math.abs(n))
  const mod10 = i % 10
  const mod100 = i % 100
  switch (language) {
    case 'id':
    case 'vi':
      return 'other'
    case 'fr':
    case 'pt':
      return i === 0 || i === 1 ? 'one' : 'other'
    case 'ru':
    case 'uk':
      if (!whole) return 'other'
      if (mod10 === 1 && mod100 !== 11) return 'one'
      if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return 'few'
      return 'many'
    case 'pl':
      if (!whole) return 'other'
      if (i === 1) return 'one'
      if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return 'few'
      return 'many'
    case 'lt':
      if (!whole) return 'many'
      if (mod10 === 1 && (mod100 < 11 || mod100 > 19)) return 'one'
      if (mod10 >= 2 && (mod100 < 11 || mod100 > 19)) return 'few'
      return 'other'
    case 'lv':
      if (whole && (mod10 === 0 || (mod100 >= 11 && mod100 <= 19))) return 'zero'
      if (whole && mod10 === 1 && mod100 !== 11) return 'one'
      return 'other'
    default:
      return whole && i === 1 ? 'one' : 'other'
  }
}

function ruleFor(language: UiLanguage): (n: number) => PluralForm {
  const known = rules.get(language)
  if (known) return known
  let rule: (n: number) => PluralForm = (n) => cldr(language, n)
  try {
    if (typeof Intl !== 'undefined' && typeof Intl.PluralRules === 'function') {
      const intl = new Intl.PluralRules(LANGUAGE_TAG[language])
      rule = (n) => intl.select(n) as PluralForm
    }
  } catch {
    // The written-out rules stand.
  }
  rules.set(language, rule)
  return rule
}

/** The form of a word that goes with `n`: `plural('uk', 5, { one: 'день', few: 'дні', many: 'днів', other: 'дня' })`. */
export function plural(language: UiLanguage, n: number, forms: PluralForms): string {
  return forms[ruleFor(language)(n)] ?? forms.other
}

/** The CLDR form without Intl, for tests that compare both. */
export function pluralFormWithoutIntl(language: UiLanguage, n: number): PluralForm {
  return cldr(language, n)
}
