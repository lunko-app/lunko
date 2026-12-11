import { decimalMark, groupMark } from '@/i18n/format'
import type { UiLanguage } from '@/i18n/language'

// Amounts on the swap and send screens: what the person types becomes the token's smallest units
// exactly, with no floating point; units become words again for the review. A comma and a point both
// mean decimals, whichever the keyboard gives, and the field shows the mark of the person's language.

/** The typed amount in the token's smallest units; null when it is not a positive amount. */
export function toUnits(text: string, decimals: number): bigint | null {
  const clean = text
    .trim()
    .replace(/[\s  ]/g, '')
    .replace(',', '.')
  if (!/^\d*\.?\d*$/.test(clean) || clean === '' || clean === '.') return null
  const [whole = '', fraction = ''] = clean.split('.')
  if (fraction.length > decimals) return null
  const units = BigInt(`${whole || '0'}${fraction.padEnd(decimals, '0')}`)
  return units > 0n ? units : null
}

/**
 * Keeps only what can be an amount while typing: digits and one decimal mark, at most `decimals`
 * places. The mark is written as the language writes it, "0.1" in English and "0,1" in Ukrainian.
 */
export function cleanAmountInput(text: string, decimals: number, lang: UiLanguage): string {
  const point = decimalMark(lang)
  let seen = false
  let places = 0
  let out = ''
  for (const char of text) {
    if (char >= '0' && char <= '9') {
      if (seen) {
        if (places >= decimals) continue
        places += 1
      }
      out += char
    } else if ((char === ',' || char === '.') && !seen && decimals > 0) {
      seen = true
      out += out === '' ? `0${point}` : point
    }
  }
  return out
}

/**
 * Smallest units as words: whole part grouped, four decimals from one up and four significant digits
 * below one, cut and never rounded up, so an estimate is never larger than the swap gives.
 */
export function formatUnits(units: bigint, decimals: number, lang: UiLanguage = 'en', digits = 4): string {
  const negative = units < 0n
  const value = negative ? -units : units
  const base = 10n ** BigInt(decimals)
  const whole = value / base
  let fraction = decimals > 0 ? (value % base).toString().padStart(decimals, '0') : ''
  if (whole > 0n) {
    // About six figures in all: a big amount loses its fraction, a small one keeps up to `digits`.
    fraction = fraction.slice(0, Math.max(0, Math.min(digits, 6 - whole.toString().length)))
  } else {
    const firstDigit = fraction.search(/[1-9]/)
    fraction = firstDigit < 0 ? '' : fraction.slice(0, firstDigit + digits)
  }
  fraction = fraction.replace(/0+$/, '')
  const grouped = whole.toString().replace(/\B(?=(\d{3})+(?!\d))/g, groupMark(lang, ' '))
  const point = decimalMark(lang)
  return `${negative ? '−' : ''}${grouped}${fraction ? `${point}${fraction}` : ''}`
}

/** The amount as the person would type it back: no grouping, the language's decimal mark. */
export function unitsToInput(units: bigint, decimals: number, lang: UiLanguage = 'en'): string {
  const base = 10n ** BigInt(decimals)
  const fraction = decimals > 0 ? (units % base).toString().padStart(decimals, '0').replace(/0+$/, '') : ''
  return `${units / base}${fraction ? `${decimalMark(lang)}${fraction}` : ''}`
}
