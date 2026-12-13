import { describe, expect, it } from '@jest/globals'

import { decimalMark } from '@/i18n/format'
import { UI_LANGUAGES, type UiLanguage } from '@/i18n/languages'

import {
  amountEditor,
  cleanAmountInput,
  editAmountInput,
  formatUnits,
  insertedText,
  parseAmountText,
  readWrittenAmount,
  toUnits,
  unitsToInput,
} from './swap-amount'

// How each interface language writes a number, as the tables below expect it: English groups with a
// comma and writes decimals with a point; these six group with a point and write decimals with a comma;
// these seven group with a space and write decimals with a comma.
const POINT_GROUPS = ['de', 'es', 'pt', 'tr', 'id', 'vi'] as const satisfies readonly UiLanguage[]
const SPACE_GROUPS = ['uk', 'ru', 'pl', 'lt', 'lv', 'et', 'fr'] as const satisfies readonly UiLanguage[]

/** What a field ends up holding: the amount as plain dot-decimal digits, `'unclear'`, or no amount. */
type Outcome = string | 'unclear' | null

function plainUnits(plain: string, decimals: number): bigint {
  const [whole = '0', fraction = ''] = plain.split('.')
  return BigInt(`${whole}${fraction.padEnd(decimals, '0')}`)
}

/** The person types the text key by key into an empty field. */
function typed(text: string, lang: UiLanguage, decimals: number): bigint | null {
  let field = ''
  for (const char of text) field = editAmountInput(field, field + char, decimals, lang).text
  return toUnits(field, decimals)
}

/** The person pastes the text into an empty field. */
function pasted(text: string, lang: UiLanguage, decimals: number): bigint | 'unclear' | null {
  const edit = editAmountInput('', text, decimals, lang)
  if (!edit.refused) return toUnits(edit.text, decimals)
  return readWrittenAmount(text, lang, decimals) === 'unclear' ? 'unclear' : null
}

function expected(outcome: Outcome, decimals: number): bigint | 'unclear' | null {
  return outcome === null || outcome === 'unclear' ? outcome : plainUnits(outcome, decimals)
}

function outcomeIn(lang: UiLanguage, row: readonly [string, Outcome, Outcome, Outcome]): Outcome {
  const [, en, pointGroups, spaceGroups] = row
  if (lang === 'en') return en
  return (POINT_GROUPS as readonly UiLanguage[]).includes(lang) ? pointGroups : spaceGroups
}

describe('swap amounts', () => {
  it('covers every interface language in the tables', () => {
    expect(['en', ...POINT_GROUPS, ...SPACE_GROUPS].sort()).toEqual([...UI_LANGUAGES].sort())
  })

  it('reads typing key by key as decimals in every language, whichever mark the keyboard gives', () => {
    const rows: readonly [string, string][] = [
      ['1,5', '1.5'],
      ['1.5', '1.5'],
      ['1,500', '1.5'],
      ['1.500', '1.5'],
      ['150.000', '150'],
      ['0,1', '0.1'],
      [',5', '0.5'],
      ['12', '12'],
      ['1500', '1500'],
      // A second mark typed after the first is ignored: the first one stays the decimal mark.
      ['1.234,5', '1.2345'],
      ['1,2,3', '1.23'],
      // A typed space is dropped.
      ['1 500', '1500'],
    ]
    for (const lang of UI_LANGUAGES) {
      for (const [text, amount] of rows)
        expect([lang, text, typed(text, lang, 9)]).toEqual([lang, text, plainUnits(amount, 9)])
    }
  })

  it('reads a pasted amount the way the language writes numbers, or does not take it', () => {
    // [pasted text, English, point groups (de es pt tr id vi), space groups (uk ru pl lt lv et fr)]
    const rows: readonly [string, Outcome, Outcome, Outcome][] = [
      // One mark before exactly three digits: the language says which it is.
      ['1,500', '1500', '1.5', '1.5'],
      ['1.500', '1.5', '1500', 'unclear'],
      ['12,345', '12345', '12.345', '12.345'],
      ['12.345', '12.345', '12345', 'unclear'],
      ['150.000', '150', '150000', 'unclear'],
      ['999,999', '999999', '999.999', '999.999'],
      // One mark before anything but three digits, or after a head a group cannot have: decimals.
      ['1,5', '1.5', '1.5', '1.5'],
      ['1.5', '1.5', '1.5', '1.5'],
      ['1,50', '1.5', '1.5', '1.5'],
      ['1.5000', '1.5', '1.5', '1.5'],
      ['0.500', '0.5', '0.5', '0.5'],
      ['0,500', '0.5', '0.5', '0.5'],
      ['.500', '0.5', '0.5', '0.5'],
      ['1234,567', '1234.567', '1234.567', '1234.567'],
      ['1234.567', '1234.567', '1234.567', '1234.567'],
      // No marks: digits as they are.
      ['1500', '1500', '1500', '1500'],
      ['  42  ', '42', '42', '42'],
      // Group marks the text states for itself read the same everywhere.
      ['1,234,567', '1234567', '1234567', '1234567'],
      ['1.234.567', '1234567', '1234567', '1234567'],
      ['1,234.56', '1234.56', '1234.56', '1234.56'],
      ['1.234,56', '1234.56', '1234.56', '1234.56'],
      ['12,345,678.9', '12345678.9', '12345678.9', '12345678.9'],
      ['1 500', '1500', '1500', '1500'],
      ['1 234,56', '1234.56', '1234.56', '1234.56'],
      ['1\u00a0234\u00a0567,5', '1234567.5', '1234567.5', '1234567.5'],
      ['1\u202f234.5', '1234.5', '1234.5', '1234.5'],
      ['1\u2009500', '1500', '1500', '1500'],
      ["1'234.5", '1234.5', '1234.5', '1234.5'],
      ['1’234,5', '1234.5', '1234.5', '1234.5'],
      ['1 234.567,5', '1234567.5', '1234567.5', '1234567.5'],
      // Not an amount anywhere.
      ['1,2,3', null, null, null],
      ['1.23.456', null, null, null],
      ['1,23.45', null, null, null],
      ['12,34,567.8', null, null, null],
      ['0,500.5', null, null, null],
      ['1234,567,890', null, null, null],
      ['1,,234', null, null, null],
      ['1 23', null, null, null],
      ['1e3', null, null, null],
      ['-5', null, null, null],
      ['$12', null, null, null],
      ['abc', null, null, null],
    ]
    for (const lang of UI_LANGUAGES) {
      for (const row of rows) {
        expect([lang, row[0], pasted(row[0], lang, 9)]).toEqual([lang, row[0], expected(outcomeIn(lang, row), 9)])
      }
    }
  })

  it('reads a mark before three digits as thousands in a currency without cents, in every language', () => {
    // A dong, a yen, a won, a rupiah: no decimals, so "150.000" and "150,000" can only be 150 000.
    const rows: readonly [string, Outcome][] = [
      ['150.000', '150000'],
      ['150,000', '150000'],
      ['1.500.000', '1500000'],
      ['1 500 000', '1500000'],
      ['150000', '150000'],
      ['150.00', '150'],
      ['150.5', 'unclear'],
      ['150,25', 'unclear'],
    ]
    for (const lang of UI_LANGUAGES) {
      for (const [text, outcome] of rows) {
        expect([lang, text, pasted(text, lang, 0)]).toEqual([lang, text, expected(outcome, 0)])
      }
      // Typed, a mark has nothing to stand for and goes: "150." then "000" is 150 000.
      expect(typed('150.000', lang, 0)).toBe(150_000n)
      expect(typed('150,000', lang, 0)).toBe(150_000n)
    }
  })

  it('takes a pasted amount only with the decimals the field allows, unless the rest are zeros', () => {
    // Two decimals: a pasted amount with more is never cut to a different number.
    expect(pasted('12.50', 'en', 2)).toBe(1250n)
    expect(pasted('12.500', 'en', 2)).toBe(1250n)
    expect(pasted('12.345', 'en', 2)).toBe('unclear')
    expect(pasted('12,345', 'uk', 2)).toBe('unclear')
    expect(pasted('12.345', 'de', 2)).toBe(1_234_500n)
    expect(pasted('0.1234567', 'en', 6)).toBe('unclear')
    expect(pasted('0.1234560', 'en', 6)).toBe(123_456n)
    // Typing past the field's decimals stops at them, as the person sees.
    expect(typed('1.239', 'en', 2)).toBe(123n)
  })

  it('keeps the field as it was when a paste is not taken, and says so', () => {
    expect(editAmountInput('5', '1.500', 9, 'uk')).toEqual({ refused: true, text: '5' })
    expect(editAmountInput('', 'abc', 9, 'en')).toEqual({ refused: true, text: '' })
    expect(editAmountInput('', '1.500', 9, 'de')).toEqual({ refused: false, text: '1500' })
    expect(editAmountInput('', '1,500', 9, 'en')).toEqual({ refused: false, text: '1500' })
    expect(editAmountInput('', '1,500', 9, 'uk')).toEqual({ refused: false, text: '1,500' })
    expect(editAmountInput('', '1 234,56', 9, 'en')).toEqual({ refused: false, text: '1234.56' })
    // A paste at the end of what the field has reads the whole text.
    expect(editAmountInput('1,5', '1,500', 9, 'uk')).toEqual({ refused: false, text: '1,500' })
    expect(editAmountInput('1', '1,500', 9, 'en')).toEqual({ refused: false, text: '1500' })
  })

  it('tells a key from a paste by what one change put in', () => {
    expect(insertedText('1.5', '1.55')).toBe('5')
    expect(insertedText('15', '1.5')).toBe('.')
    expect(insertedText('1.5', '1.5')).toBe('')
    expect(insertedText('1.55', '1.5')).toBe('')
    expect(insertedText('', '1,500')).toBe('1,500')
    expect(insertedText('1', '1,500')).toBe(',500')
    expect(insertedText('12', '1992')).toBe('99')
  })

  it('keeps keys typed faster than the field redraws as typing, in every language', () => {
    // The field shows the mark as the language writes it while the phone still holds the one typed.
    expect(insertedText('1.50', '1,500')).toBe('0')
    expect(editAmountInput('1.50', '1,500', 6, 'en')).toEqual({ refused: false, text: '1.500' })
    expect(editAmountInput('1,50', '1.500', 6, 'uk')).toEqual({ refused: false, text: '1,500' })
    // Two keys before the screen draws the first: each reads against the text the field last took.
    for (const lang of UI_LANGUAGES) {
      const mark = decimalMark(lang)
      const typed = mark === '.' ? ',' : '.'
      const field = amountEditor(`1${mark}5`)
      expect([lang, field.edit(`1${typed}50`, 6, lang)]).toEqual([lang, { refused: false, text: `1${mark}50` }])
      expect([lang, field.edit(`1${typed}500`, 6, lang)]).toEqual([lang, { refused: false, text: `1${mark}500` }])
    }
    // Read against the older text instead, those two keys would look like a paste of "1,500".
    expect(editAmountInput('1.5', '1,500', 6, 'en')).toEqual({ refused: false, text: '1500' })
    // The next key reads against what the screen put in the field itself; a paste is still a paste.
    const field = amountEditor('')
    field.sync('25')
    expect(field.edit('250', 6, 'en')).toEqual({ refused: false, text: '250' })
    field.sync('')
    expect(field.edit('1,500', 6, 'en')).toEqual({ refused: false, text: '1500' })
    field.sync('')
    expect(field.edit('1.500', 6, 'uk')).toEqual({ refused: true, text: '' })
  })

  it('turns typed text into exact smallest units', () => {
    expect(toUnits('0,1', 9)).toBe(100_000_000n)
    expect(toUnits('0.000001', 6)).toBe(1n)
    expect(toUnits('12', 6)).toBe(12_000_000n)
    expect(toUnits('1 000,5', 6)).toBe(1_000_500_000n)
  })

  it('refuses what is not a positive amount', () => {
    expect(toUnits('', 9)).toBeNull()
    expect(toUnits('0', 9)).toBeNull()
    expect(toUnits('abc', 9)).toBeNull()
    expect(toUnits('0.0000001', 6)).toBeNull()
  })

  it('keeps typing clean', () => {
    expect(cleanAmountInput(',5', 9, 'uk')).toBe('0,5')
    expect(cleanAmountInput('1,23456789', 6, 'uk')).toBe('1,234567')
    expect(cleanAmountInput('5,', 0, 'uk')).toBe('5')
    expect(cleanAmountInput('5.', 0, 'en')).toBe('5')
    // A second mark or a letter typed at the end is ignored.
    expect(cleanAmountInput('1,2,', 9, 'uk')).toBe('1,2')
    expect(cleanAmountInput('1.2.', 9, 'en')).toBe('1.2')
    expect(cleanAmountInput('0.12a', 9, 'uk')).toBe('0,12')
    expect(cleanAmountInput('1,5.', 9, 'en')).toBe('1.5')
    expect(editAmountInput('1,2', '1,2,', 9, 'uk')).toEqual({ refused: false, text: '1,2' })
    expect(editAmountInput('1.234', '1.234,', 9, 'en')).toEqual({ refused: false, text: '1.234' })
  })

  it('leaves what is not an amount as it is, so the person sees it and it never sends', () => {
    for (const text of ['0.12a3', '1,2,3', '1.2.3', '1,23.45', '12,34,567.8', '1e3', '-5', '$12', '1.5.']) {
      const shown = cleanAmountInput(text, 9, 'en')
      if (text === '1.5.') expect(shown).toBe('1.5')
      else expect(shown).toBe(text)
      if (text !== '1.5.') expect(toUnits(shown, 9)).toBeNull()
    }
  })

  it('writes the decimal mark of the language, whichever mark the keyboard gives', () => {
    expect(cleanAmountInput('0.1', 9, 'en')).toBe('0.1')
    expect(cleanAmountInput('0,1', 9, 'en')).toBe('0.1')
    expect(cleanAmountInput(',5', 9, 'en')).toBe('0.5')
    expect(cleanAmountInput('0,1', 9, 'uk')).toBe('0,1')
    expect(cleanAmountInput('0.1', 9, 'uk')).toBe('0,1')
    expect(cleanAmountInput('.5', 9, 'uk')).toBe('0,5')
    for (const lang of UI_LANGUAGES) {
      for (const typedText of ['0.1', '0,1']) {
        expect(cleanAmountInput(typedText, 9, lang)).toBe(`0${decimalMark(lang)}1`)
      }
    }
  })

  it('keeps the mark a chip wrote while the person goes on typing', () => {
    expect(cleanAmountInput(`${unitsToInput(100_000_000n, 9, 'en')}5`, 9, 'en')).toBe('0.15')
    expect(cleanAmountInput(`${unitsToInput(100_000_000n, 9, 'uk')}5`, 9, 'uk')).toBe('0,15')
  })

  it('reads the same amount from either mark, so what the person signs never changes', () => {
    expect(toUnits('0.1', 9)).toBe(100_000_000n)
    expect(toUnits('0,1', 9)).toBe(100_000_000n)
    for (const lang of UI_LANGUAGES) {
      expect(toUnits(cleanAmountInput('0.1', 9, lang), 9)).toBe(100_000_000n)
      expect(toUnits(unitsToInput(1_500_000n, 6, lang), 6)).toBe(1_500_000n)
      // An amount the app wrote with a point ("0.125") reads as written in the field of every language.
      expect(toUnits(cleanAmountInput('0.125', 9, lang), 9)).toBe(125_000_000n)
    }
  })

  it('reads typed text and the app’s own text by the typing rules, never as a different number', () => {
    const read = (text: string) => {
      const amount = parseAmountText(text)
      return amount ? `${amount.whole}|${amount.fraction}|${amount.mark ? 'mark' : ''}` : null
    }
    // Both marks: the last is the decimal mark, the other groups thousands.
    expect(read('1,234.56')).toBe('1234|56|mark')
    expect(read('1.234,56')).toBe('1234|56|mark')
    expect(read('12,345,678.9')).toBe('12345678|9|mark')
    expect(read('12.345.678,9')).toBe('12345678|9|mark')
    expect(read('1,23.45')).toBeNull()
    expect(read('1,2345.6')).toBeNull()
    expect(read('1.234,5,6')).toBeNull()
    expect(read('1,234.5.6')).toBeNull()
    expect(read('1.234,56.7')).toBeNull()
    expect(read(',234.5')).toBeNull()
    expect(read('0,234.5')).toBeNull()
    // One mark, once: the decimal mark — a typed "1,234" is 1.234; a pasted one reads by the language.
    expect(read('1,234')).toBe('1|234|mark')
    expect(read('1.5')).toBe('1|5|mark')
    expect(read('0,1')).toBe('0|1|mark')
    expect(read('.5')).toBe('|5|mark')
    expect(read('5.')).toBe('5||mark')
    // The same mark several times: group marks, a head of one to three digits, then three per group.
    expect(read('1,234,567')).toBe('1234567||')
    expect(read('1.234.567')).toBe('1234567||')
    expect(read('1,2,3')).toBeNull()
    expect(read('1.23.456')).toBeNull()
    expect(read('1,,234')).toBeNull()
    expect(read('1,234,')).toBeNull()
    expect(read(',234,567')).toBeNull()
    expect(read('1234,567,890')).toBeNull()
    expect(read('0,234,567')).toBeNull()
    // Spaces of every width and apostrophes group thousands.
    expect(read('1 234 567')).toBe('1234567||')
    expect(read('1\u00a0234,5')).toBe('1234|5|mark')
    expect(read('1\u2009234.5')).toBe('1234|5|mark')
    expect(read('1\u202f234,5')).toBe('1234|5|mark')
    expect(read("1'234'567.5")).toBe('1234567|5|mark')
    expect(read('1’234.5')).toBe('1234|5|mark')
    expect(read('1 234.567,5')).toBe('1234567|5|mark')
    expect(read('1 23')).toBeNull()
    expect(read('1  234')).toBeNull()
    expect(read('1,5 000')).toBeNull()
    expect(read('1 234,5 6')).toBeNull()
    // Anything else is not an amount.
    for (const text of ['', ' ', 'abc', '1e3', '-1', '+1', '1_000', '١٢٣', '1/2', '0x10', '∞', '1\t234', '1\n234']) {
      expect(read(text)).toBeNull()
      for (const lang of UI_LANGUAGES) expect(readWrittenAmount(text, lang, 9)).toBeNull()
    }
  })

  it('shows units as words, never rounded up', () => {
    expect(formatUnits(612_844n, 6)).toBe('0.6128')
    expect(formatUnits(6_128_449n, 6, 'uk')).toBe('6,1284')
    expect(formatUnits(1_234_567_890_000n, 6)).toBe('1,234,567')
    expect(formatUnits(265_548_971_600n, 6, 'uk')).toBe('265\u202f548')
    expect(formatUnits(1_234_567_800n, 6)).toBe('1,234.56')
    expect(formatUnits(123_456_789n, 6)).toBe('123.456')
    expect(formatUnits(1_870n, 5, 'uk')).toBe('0,0187')
    expect(formatUnits(0n, 9)).toBe('0')
  })

  it('gives an amount back as typed', () => {
    expect(unitsToInput(100_000_000n, 9, 'uk')).toBe('0,1')
    expect(unitsToInput(100_000_000n, 9, 'en')).toBe('0.1')
    expect(unitsToInput(12_000_000n, 6)).toBe('12')
  })
})
