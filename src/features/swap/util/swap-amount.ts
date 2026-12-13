import { decimalMark, groupMark } from '@/i18n/format'
import type { UiLanguage } from '@/i18n/language'

// Amounts on the swap and send screens and in chat money commands: text becomes the token's smallest
// units exactly, with no floating point; units become words again for the review. Never a different
// number: what does not read one way only is not read.
// - Typed key by key, a comma and a point both mean decimals, whichever the keyboard gives, and the
//   field shows the mark of the person's language.
// - Written out whole — pasted, autofilled or in a chat message — an amount reads the way the person's
//   language writes numbers. A mark before exactly three digits groups thousands where the language
//   groups with it ("1,500" in English, "1.500" in German, "150.000" in Vietnamese) and is the decimal
//   mark where the language writes decimals with it ("1,500" in Ukrainian). A mark the language uses
//   for neither ("1.500" in Ukrainian) could be either, so the amount is not taken and the person types
//   it in. In a currency without cents (a dong, a yen) such a mark can only group thousands.
// - Group marks the text states for itself read the same in every language: "1,234.56", "1 234,56",
//   "1.234.567".

/** An amount read from text: the whole digits, the decimal digits, and whether a decimal mark was there. */
export interface AmountText {
  readonly whole: string
  readonly fraction: string
  readonly mark: boolean
}

/** A written amount: what it says, or that it reads two ways (`'unclear'`), or that it is no amount (`null`). */
export type WrittenAmount = AmountText | 'unclear' | null

/** Spaces of every width and apostrophes group thousands; they never mean decimals. */
const GROUP_ONLY = /[\u0020\u00a0\u2007\u2009\u202f'\u2019\u02bc]/
const AMOUNT_CHARACTERS = /^[0-9.,\u0020\u00a0\u2007\u2009\u202f'\u2019\u02bc]+$/
/** The first group of a grouped number: one to three digits, no leading zero. */
const HEAD = /^[1-9]\d{0,2}$/

type Mark = ',' | '.'

/** How a comma or a point that appears once, with no other mark, reads. */
type LoneMark = (mark: Mark, before: string, after: string) => 'decimal' | 'group' | 'unclear'

function count(text: string, char: string): number {
  return text.split(char).length - 1
}

function readAmount(text: string, lone: LoneMark): WrittenAmount {
  const clean = text.trim()
  if (clean === '' || !AMOUNT_CHARACTERS.test(clean)) return null
  const commas = count(clean, ',')
  const points = count(clean, '.')
  let decimal: Mark | null = null
  let group: Mark | null = null
  if (commas > 0 && points > 0) {
    decimal = clean.lastIndexOf(',') > clean.lastIndexOf('.') ? ',' : '.'
    group = decimal === ',' ? '.' : ','
    if (count(clean, decimal) !== 1) return null
  } else if (commas + points === 1) {
    const mark: Mark = commas > 0 ? ',' : '.'
    const at = clean.indexOf(mark)
    // Where spaces or apostrophes group the thousands, the one mark left is the decimal mark.
    const reading = GROUP_ONLY.test(clean) ? 'decimal' : lone(mark, clean.slice(0, at), clean.slice(at + 1))
    if (reading === 'unclear') return 'unclear'
    if (reading === 'decimal') decimal = mark
    else group = mark
  } else if (commas + points > 1) {
    group = commas > 0 ? ',' : '.'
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
  if (!HEAD.test(first) || rest.some((part) => !/^\d{3}$/.test(part))) return null
  return { fraction, mark: decimal !== null, whole: groups.join('') }
}

/** Typed key by key: a lone comma or point is the decimal mark, whichever the keyboard gave. */
const TYPED: LoneMark = () => 'decimal'

/** Written out whole: a lone mark before a thousands group reads as the person's language writes it. */
function writtenIn(lang: UiLanguage, decimals: number): LoneMark {
  return (mark, before, after) => {
    // A group has exactly three digits after a head of one to three, so anything else is the decimal mark.
    if (!/^\d{3}$/.test(after) || !HEAD.test(before)) return 'decimal'
    if (decimals <= 0) return 'group'
    if (mark === groupMark(lang, '\u00a0')) return 'group'
    if (mark === decimalMark(lang)) return 'decimal'
    return 'unclear'
  }
}

/**
 * Reads an amount typed key by key, or one the app wrote itself ("0.1"), or returns null:
 * - a comma and a point both present: the last one is the decimal mark, the other groups thousands;
 * - one comma or one point, once: the decimal mark;
 * - the same mark several times: it groups thousands, and the amount has no decimals;
 * - spaces (also no-break and thin ones) and apostrophes group thousands.
 * The first group has one to three digits and every later group exactly three; anything else is not
 * an amount. A pasted or written amount goes through `readWrittenAmount`, which knows the language.
 */
export function parseAmountText(text: string): AmountText | null {
  const read = readAmount(text, TYPED)
  return read === 'unclear' ? null : read
}

/**
 * Reads an amount written out whole — pasted, autofilled or in a chat message — in the person's
 * language, for a field that takes `decimals` places. The rules of `parseAmountText`, except for a lone
 * comma or point before exactly three digits: a group mark where the language groups with it or the
 * field has no decimals, the decimal mark where the language writes decimals with it, and `'unclear'`
 * otherwise. More decimals than the field takes are `'unclear'` too, unless they are zeros.
 */
export function readWrittenAmount(text: string, lang: UiLanguage, decimals: number): WrittenAmount {
  const read = readAmount(text, writtenIn(lang, decimals))
  if (read === null || read === 'unclear') return read
  const places = Math.max(0, decimals)
  if (read.fraction.length <= places) return read
  if (/[1-9]/.test(read.fraction.slice(places))) return 'unclear'
  return { ...read, fraction: read.fraction.slice(0, places) }
}

/** The amount in the token's smallest units; null when it is not a positive amount. */
function unitsOf(amount: AmountText | null, decimals: number): bigint | null {
  if (!amount || (amount.whole === '' && amount.fraction === '')) return null
  if (amount.fraction.length > decimals) return null
  const units = BigInt(`${amount.whole || '0'}${amount.fraction.padEnd(decimals, '0')}`)
  return units > 0n ? units : null
}

/**
 * A typed amount, the field's own text or one the app wrote ("0.1"), in the token's smallest units;
 * null when it is not a positive amount or has more decimals than the token. A pasted or written amount
 * is read with `readWrittenAmount` first.
 */
export function toUnits(text: string, decimals: number): bigint | null {
  return unitsOf(parseAmountText(text), decimals)
}

/** An amount as the field shows it: no grouping, at most `decimals` places, the language's mark. */
function amountInput(amount: AmountText, decimals: number, lang: UiLanguage): string {
  if (decimals <= 0 || !amount.mark) return amount.whole
  return `${amount.whole || '0'}${decimalMark(lang)}${amount.fraction.slice(0, decimals)}`
}

/**
 * Keeps the amount field clean while the person types: digits and one decimal mark, at most
 * `decimals` places, the mark written as the language writes it ("0.1" in English, "0,1" in
 * Ukrainian). A stray mark or letter typed at the end is ignored. Anything else that does not read as
 * an amount stays as it is, so the person sees it, and `toUnits` refuses it. Also writes an amount the
 * app made itself ("0.1") in the field's form.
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

/** One change of an amount field. */
export interface AmountEdit {
  /** What the field shows now. */
  readonly text: string
  /** A pasted amount was not taken: it reads two ways in this language, or not as an amount at all. */
  readonly refused: boolean
}

/** For telling a key from a paste: the field writes either mark as the language's own, so they count as one. */
function asOneMark(text: string): string {
  return text.replace(/,/g, '.')
}

/**
 * What one change put in: the text between the part it kept in front and the part it kept behind. A
 * comma and a point count as the same mark, since the field may have turned the one into the other
 * (`1,5` shown as `1.5`) while the next key was already on its way.
 */
export function insertedText(previous: string, next: string): string {
  const before = asOneMark(previous)
  const after = asOneMark(next)
  let start = 0
  while (start < before.length && start < after.length && before[start] === after[start]) start += 1
  let end = 0
  while (
    end < before.length - start &&
    end < after.length - start &&
    before[before.length - 1 - end] === after[after.length - 1 - end]
  ) {
    end += 1
  }
  return next.slice(start, next.length - end)
}

/**
 * The next text of an amount field after one change. A key reads as typing (`cleanAmountInput`): the
 * first comma or point typed is the decimal mark, and another one typed after it is ignored. More than
 * one character at once is a paste or an autofill: the whole text reads in the person's language
 * (`readWrittenAmount`); when it reads two ways or not at all, the field keeps what it had and says so
 * (`refused`), so the person types the amount in.
 */
export function editAmountInput(previous: string, next: string, decimals: number, lang: UiLanguage): AmountEdit {
  const put = insertedText(previous, next)
  if (put.length <= 1) {
    if (/^[.,]$/.test(put) && (next.match(/[.,]/g)?.length ?? 0) > 1) return { refused: false, text: previous }
    return { refused: false, text: cleanAmountInput(next, decimals, lang) }
  }
  const read = readWrittenAmount(next, lang, decimals)
  if (read === null || read === 'unclear') return { refused: true, text: previous }
  return { refused: false, text: amountInput(read, decimals, lang) }
}

/** One amount field's reader of changes (`amountEditor`). */
export interface AmountEditor {
  /** The next text after one change, read against the text the field last took. */
  edit(next: string, decimals: number, lang: UiLanguage): AmountEdit
  /** The text the screen put in the field itself (a share chip, another currency). */
  sync(text: string): void
}

/**
 * Reads an amount field's changes against the text it last took, not the text last drawn: a fast
 * typist's keys can arrive before the screen draws the previous one, and two keys read against the
 * older text would look like a paste.
 */
export function amountEditor(initial: string): AmountEditor {
  let taken = initial
  return {
    edit(next, decimals, lang) {
      const edit = editAmountInput(taken, next, decimals, lang)
      taken = edit.text
      return edit
    },
    sync(text) {
      taken = text
    },
  }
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
