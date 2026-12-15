import type { FormatWords } from '@/i18n/catalog'
import { CATALOGS } from '@/i18n/catalogs'
import { LANGUAGE_TAG, type UiLanguage } from '@/i18n/languages'

// How numbers and dates read in each interface language, from Intl with the language's tag. The
// source formatters keep their English and Ukrainian output as it was; every other language takes
// its marks here. Where the engine lacks a part of Intl, the CLDR values for these languages are
// written out below, and a test keeps the two in step.

export interface NumberMarks {
  /** Between thousands: "," "." or a no-break space. */
  group: string
  /** Before the fraction. */
  decimal: string
  /** The per cent sign with its space, before or after the number: "{n} %" or "%{n}". */
  percent: string
  /** Where an amount of money puts its sign: "{n} {s}" or "{s}{n}". */
  money: string
}

const NBSP = '\u00a0'
const NNBSP = '\u202f'

/** CLDR marks for the catalog languages, used when Intl cannot tell them. */
export const WRITTEN_MARKS: Record<UiLanguage, NumberMarks> = {
  de: { decimal: ',', group: '.', money: `{n}${NBSP}{s}`, percent: `{n}${NBSP}%` },
  en: { decimal: '.', group: ',', money: '{s}{n}', percent: '{n}%' },
  es: { decimal: ',', group: '.', money: `{n}${NBSP}{s}`, percent: `{n}${NBSP}%` },
  et: { decimal: ',', group: NBSP, money: `{n}${NBSP}{s}`, percent: '{n}%' },
  fr: { decimal: ',', group: NNBSP, money: `{n}${NBSP}{s}`, percent: `{n}${NBSP}%` },
  id: { decimal: ',', group: '.', money: '{s}{n}', percent: '{n}%' },
  lt: { decimal: ',', group: NBSP, money: `{n}${NBSP}{s}`, percent: `{n}${NBSP}%` },
  lv: { decimal: ',', group: NBSP, money: `{n}${NBSP}{s}`, percent: '{n}%' },
  pl: { decimal: ',', group: NBSP, money: `{n}${NBSP}{s}`, percent: '{n}%' },
  pt: { decimal: ',', group: '.', money: `{s}${NBSP}{n}`, percent: '{n}%' },
  ru: { decimal: ',', group: NBSP, money: `{n}${NBSP}{s}`, percent: `{n}${NBSP}%` },
  tr: { decimal: ',', group: '.', money: '{s}{n}', percent: '%{n}' },
  uk: { decimal: ',', group: NBSP, money: `{n}${NBSP}{s}`, percent: '{n}%' },
  vi: { decimal: ',', group: '.', money: `{n}${NBSP}{s}`, percent: '{n}%' },
}

const marks = new Map<UiLanguage, NumberMarks>()

type Part = { type: string; value: string }

function partsOf(format: Intl.NumberFormat, value: number): Part[] | null {
  return typeof format.formatToParts === 'function' ? (format.formatToParts(value) as Part[]) : null
}

/** The marks Intl writes for a language, or null when the engine cannot say. */
export function intlMarks(language: UiLanguage): NumberMarks | null {
  try {
    const tag = LANGUAGE_TAG[language]
    const number = partsOf(
      new Intl.NumberFormat(tag, { maximumFractionDigits: 1, minimumFractionDigits: 1, useGrouping: true }),
      1234567.5,
    )
    const percent = partsOf(
      new Intl.NumberFormat(tag, { maximumFractionDigits: 1, minimumFractionDigits: 1, style: 'percent' }),
      0.125,
    )
    const money = partsOf(
      new Intl.NumberFormat(tag, {
        currency: 'UAH',
        currencyDisplay: 'narrowSymbol',
        minimumFractionDigits: 2,
        style: 'currency',
      }),
      12.5,
    )
    if (!number || !percent || !money) return null
    const group = number.find((p) => p.type === 'group')?.value
    const decimal = number.find((p) => p.type === 'decimal')?.value
    if (!group || !decimal) return null
    const pattern = (parts: Part[], sign: string, symbol: string) =>
      parts
        .map((p) =>
          p.type === sign ? symbol : ['integer', 'group', 'decimal', 'fraction'].includes(p.type) ? '\u0000' : p.value,
        )
        .join('')
        .replace(/\u0000+/, '{n}')
    return {
      decimal,
      group,
      money: pattern(money, 'currency', '{s}'),
      percent: pattern(percent, 'percentSign', '%'),
    }
  } catch {
    return null
  }
}

/** The number marks of a language: Intl's, or the written CLDR values. */
export function numberMarks(language: UiLanguage): NumberMarks {
  const known = marks.get(language)
  if (known) return known
  const found = intlMarks(language) ?? WRITTEN_MARKS[language]
  marks.set(language, found)
  return found
}

/** Groups the whole digits of a plain number string ("1234567.5") and puts the language's decimal mark. */
export function localNumber(plain: string, language: UiLanguage): string {
  const negative = plain.startsWith('-') || plain.startsWith('−')
  const [whole = '0', fraction] = plain.replace(/^[-−]/, '').split('.')
  const { decimal, group } = numberMarks(language)
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, group)
  return `${negative ? '−' : ''}${grouped}${fraction ? `${decimal}${fraction}` : ''}`
}

/** A per cent value already written with the language's marks: "6,2 %", "%6,2", "6.2%". */
export function localPercent(number: string, language: UiLanguage): string {
  return numberMarks(language).percent.replace('{n}', number)
}

/** The formatter words of a catalog language. */
export function formatWords(language: Exclude<UiLanguage, 'en' | 'uk'>): FormatWords {
  return CATALOGS[language].format
}

function dateText(language: UiLanguage, date: Date, options: Intl.DateTimeFormatOptions): string {
  try {
    return new Intl.DateTimeFormat(LANGUAGE_TAG[language], options).format(date)
  } catch {
    return new Intl.DateTimeFormat('en-US', options).format(date)
  }
}

/** "7 déc.", "7. Dez.", "7 дек." — a day of the month with its short month. */
export function dayAndMonth(language: UiLanguage, date: Date): string {
  return dateText(language, date, { day: 'numeric', month: 'short' })
}

/** "déc. 2025", "Dez. 2025". */
export function monthAndYear(language: UiLanguage, date: Date): string {
  return dateText(language, date, { month: 'short', year: 'numeric' })
}

/** "7 déc. 2025", "7. Dez. 2025". */
export function fullDate(language: UiLanguage, date: Date): string {
  return dateText(language, date, { day: 'numeric', month: 'short', year: 'numeric' })
}

const SOURCE_MONTHS: Record<'en' | 'uk', readonly string[]> = {
  en: ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'],
  uk: ['січ.', 'лют.', 'бер.', 'квіт.', 'трав.', 'черв.', 'лип.', 'серп.', 'вер.', 'жовт.', 'лист.', 'груд.'],
}

/**
 * The reader's local day with its year, the way money history writes it: "Dec 15, 2026", "15 груд. 2026", and
 * the language's own short form in a catalog language ("15 déc. 2026").
 */
export function localDay(language: UiLanguage, date: Date): string {
  if (language !== 'en' && language !== 'uk') return fullDate(language, date)
  const month = SOURCE_MONTHS[language][date.getMonth()] ?? ''
  return language === 'uk'
    ? `${date.getDate()} ${month} ${date.getFullYear()}`
    : `${month} ${date.getDate()}, ${date.getFullYear()}`
}

/** The reader's local time on a 24-hour clock: "14:02". */
export function localClock(date: Date): string {
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`
}

/** The decimal mark: "." in English, "," in Ukrainian, the language's own in a catalog language. */
export function decimalMark(language: UiLanguage): string {
  return language === 'en' ? '.' : language === 'uk' ? ',' : numberMarks(language).decimal
}

/**
 * The thousands mark: "," in English; in Ukrainian the space each source formatter has always used
 * (`ukGroup`); the language's own in a catalog language.
 */
export function groupMark(language: UiLanguage, ukGroup: string): string {
  return language === 'en' ? ',' : language === 'uk' ? ukGroup : numberMarks(language).group
}
