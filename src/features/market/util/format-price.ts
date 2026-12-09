import { noData } from '@/features/market/util/format'
import { decimalMark, formatWords, groupMark } from '@/i18n/format'
import type { UiLanguage } from '@/i18n/language'

// A price in US dollars as people read it on a market list: whole digits grouped, two decimals
// above one dollar, four significant digits below it, never an exponent ("$0.0004896"). Below a
// millionth of a dollar the zeros are counted, as crypto markets write it: "$0.0₈2751" is
// $0.000000002751 — never "$0" for a price that is not zero.

const THIN = ' '
const SUBSCRIPT_DIGITS = '₀₁₂₃₄₅₆₇₈₉'

function subscript(count: number): string {
  return [...String(count)].map((digit) => SUBSCRIPT_DIGITS[Number(digit)]).join('')
}

function withDecimal(text: string, lang: UiLanguage): string {
  const [whole = '0', fraction] = text.split('.')
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, groupMark(lang, THIN))
  return fraction ? `${grouped}${decimalMark(lang)}${fraction}` : grouped
}

export function formatPrice(value: number | null, lang: UiLanguage = 'en'): string {
  if (value === null || !Number.isFinite(value) || value < 0) return noData(lang)
  let text: string
  if (value >= 1) {
    text = value.toFixed(2)
  } else if (value === 0) {
    text = '0'
  } else if (value < 1e-6) {
    // toPrecision writes these as "2.751e-9": eight zeros after the point, then the digits.
    const [mantissa = '0', exponent = '0'] = value.toPrecision(4).split('e')
    const digits = mantissa.replace('.', '').replace(/0+$/, '')
    return `$0${decimalMark(lang)}0${subscript(-Number(exponent) - 1)}${digits}`
  } else {
    const digits = Math.min(12, Math.max(2, Math.ceil(-Math.log10(value)) + 3))
    text = value.toFixed(digits).replace(/0+$/, '').replace(/\.$/, '')
  }
  return `$${withDecimal(text, lang)}`
}

const UNITS = {
  en: [
    [1e12, 'T'],
    [1e9, 'B'],
    [1e6, 'M'],
    [1e3, 'K'],
  ],
  uk: [
    [1e12, `${THIN}трлн`],
    [1e9, `${THIN}млрд`],
    [1e6, `${THIN}млн`],
    [1e3, `${THIN}тис.`],
  ],
} as const

function unitsIn(lang: UiLanguage): readonly (readonly [number, string])[] {
  if (lang === 'en' || lang === 'uk') return UNITS[lang]
  const words = formatWords(lang).units
  return [
    [1e12, words.trillion],
    [1e9, words.billion],
    [1e6, words.million],
    [1e3, words.thousand],
  ]
}

/** A big number of dollars or units, shortened and cut, never rounded up: "$36.25B" / "$36,25 млрд". */
export function formatCompact(value: number | null, lang: UiLanguage = 'en', dollars = true): string {
  if (value === null || !Number.isFinite(value)) return noData(lang)
  const sign = dollars ? '$' : ''
  for (const [size, unit] of unitsIn(lang)) {
    if (Math.abs(value) >= size) {
      const shown = (Math.floor((value / size) * 100) / 100).toFixed(2)
      return `${sign}${withDecimal(shown, lang)}${unit}`
    }
  }
  return `${sign}${withDecimal(value.toFixed(0), lang)}`
}
