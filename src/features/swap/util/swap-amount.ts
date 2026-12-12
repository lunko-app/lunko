import { decimalMark, groupMark } from '@/i18n/format'
import type { UiLanguage } from '@/i18n/language'

// Amounts on the swap and send screens: what the person types or pastes becomes the token's smallest
// units exactly, with no floating point; units become words again for the review. A comma and a point
// both mean decimals, whichever the keyboard gives, and the field shows the mark of the person's
// language. A pasted amount with group marks ("1,234.56", "1 234,56", "1.234.567") reads as the number
// it says, or not at all: never as a different number.

/** An amount read from text: the whole digits, the decimal digits, and whether a decimal mark was there. */
export interface AmountText {
  readonly whole: string
  readonly fraction: string
  readonly mark: boolean
}

/** Spaces of every width and apostrophes group thousands; they never mean decimals. */
const GROUP_ONLY = /[\u0020\u00a0\u2007\u2009\u202f'\u2019\u02bc]/
const AMOUNT_CHARACTERS = /^[0-9.,\u0020\u00a0\u2007\u2009\u202f'\u2019\u02bc]+$/

function count(text: string, char: string): number {
  return text.split(char).length - 1
}

/**
 * Reads an amount the way people write it, or returns null:
 * - a comma and a point both present: the last one is the decimal mark, the other groups thousands;
 * - one comma or one point, once: the decimal mark;
 * - the same mark several times: it groups thousands, and the amount has no decimals;
 * - spaces (also no-break and thin ones) and apostrophes group thousands.
 * Every group after the first has exactly three digits; anything else is not an amount.
 */
export function parseAmountText(text: string): AmountText | null {
  const clean = text.trim()
  if (clean === '' || !AMOUNT_CHARACTERS.test(clean)) return null
  const commas = count(clean, ',')
  const points = count(clean, '.')
  let decimal: ',' | '.' | null = null
  let group: ',' | '.' | null = null
  if (commas > 0 && points > 0) {
    decimal = clean.lastIndexOf(',') > clean.lastIndexOf('.') ? ',' : '.'
    group = decimal === ',' ? '.' : ','
    if (count(clean, decimal) !== 1) return null
  } else if (commas + points > 0) {
    const mark = commas > 0 ? ',' : '.'
    if (commas + points === 1) decimal = mark
    else group = mark
  }

  const at = decimal === null ? -1 : clean.indexOf(decimal)
  const wholeText = at < 0 ? clean : clean.slice(0, at)
  const fraction = at < 0 ? '' : clean.slice(at + 1)
  if (!/^\d*$/.test(fraction)) return null

  const groups: string[] = []
  let current = ''
  for (const char of wholeText) {
    if (char === group || GROUP_ONLY.test(char)) {
      groups.push(current)
      current = ''
    } else {
      current += char
    }
  }
  groups.push(current)
  if (groups.length === 1) {
    if (!/^\d*$/.test(wholeText)) return null
    return { fraction, mark: decimal !== null, whole: wholeText }
  }
  const [first = '', ...rest] = groups
  if (!/^\d+$/.test(first) || rest.some((part) => !/^\d{3}$/.test(part))) return null
  return { fraction, mark: decimal !== null, whole: groups.join('') }
}

/** The typed amount in the token's smallest units; null when it is not a positive amount. */
export function toUnits(text: string, decimals: number): bigint | null {
  const amount = parseAmountText(text)
  if (!amount || (amount.whole === '' && amount.fraction === '')) return null
  if (amount.fraction.length > decimals) return null
  const units = BigInt(`${amount.whole || '0'}${amount.fraction.padEnd(decimals, '0')}`)
  return units > 0n ? units : null
}

/** An amount as the field shows it: no grouping, at most `decimals` places, the language's mark. */
function amountInput(amount: AmountText, decimals: number, lang: UiLanguage): string {
  if (decimals <= 0 || !amount.mark) return amount.whole
  return `${amount.whole || '0'}${decimalMark(lang)}${amount.fraction.slice(0, decimals)}`
}

/**
 * Keeps the amount field clean: digits and one decimal mark, at most `decimals` places, the mark
 * written as the language writes it ("0.1" in English, "0,1" in Ukrainian). A pasted amount loses its
 * group marks. A stray mark or letter typed at the end is ignored. Anything else that does not read as
 * an amount stays as it is, so the person sees it, and `toUnits` refuses it.
 */
export function cleanAmountInput(text: string, decimals: number, lang: UiLanguage): string {
  const amount = parseAmountText(text)
  if (amount) return amountInput(amount, decimals, lang)
  if (text.length > 1 && !/\d/.test(text.slice(-1))) {
    const before = parseAmountText(text.slice(0, -1))
    if (before) return amountInput(before, decimals, lang)
  }
  return text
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
  const grouped = whole.toString().replace(/\B(?=(\d{3})+(?!\d))/g, groupMark(lang, '\u202f'))
  const point = decimalMark(lang)
  return `${negative ? '−' : ''}${grouped}${fraction ? `${point}${fraction}` : ''}`
}

/** The amount as the person would type it back: no grouping, the language's decimal mark. */
export function unitsToInput(units: bigint, decimals: number, lang: UiLanguage = 'en'): string {
  const base = 10n ** BigInt(decimals)
  const fraction = decimals > 0 ? (units % base).toString().padStart(decimals, '0').replace(/0+$/, '') : ''
  return `${units / base}${fraction ? `${decimalMark(lang)}${fraction}` : ''}`
}
