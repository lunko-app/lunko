import { describe, expect, it } from '@jest/globals'

import { decimalMark } from '@/i18n/format'
import { UI_LANGUAGES } from '@/i18n/languages'

import { cleanAmountInput, formatUnits, parseAmountText, toUnits, unitsToInput } from './swap-amount'

describe('swap amounts', () => {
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
  })

  it('leaves what is not an amount as it is, so the person sees it and it never sends', () => {
    for (const text of ['0.12a3', '1,2,3', '1.2.3', '1,23.45', '12,34,567.8', '1e3', '-5', '$12', '1.5.']) {
      const shown = cleanAmountInput(text, 9, 'en')
      if (text === '1.5.') expect(shown).toBe('1.5')
      else expect(shown).toBe(text)
      if (text !== '1.5.') expect(toUnits(shown, 9)).toBeNull()
    }
  })

  it('reads a pasted amount with group marks as the number it says', () => {
    expect(cleanAmountInput('1,234.56', 9, 'en')).toBe('1234.56')
    expect(cleanAmountInput('1,234.56', 9, 'uk')).toBe('1234,56')
    expect(cleanAmountInput('1.234,56', 9, 'en')).toBe('1234.56')
    expect(cleanAmountInput('1 234,56', 9, 'uk')).toBe('1234,56')
    expect(cleanAmountInput('1\u00a0234\u00a0567,5', 9, 'uk')).toBe('1234567,5')
    expect(cleanAmountInput("1'234.5", 6, 'en')).toBe('1234.5')
    expect(cleanAmountInput('1,234,567', 9, 'en')).toBe('1234567')
    expect(cleanAmountInput('  1,234.56  ', 9, 'en')).toBe('1234.56')
    expect(toUnits('1,234.56', 6)).toBe(1_234_560_000n)
    expect(toUnits('1.234,56', 6)).toBe(1_234_560_000n)
    expect(toUnits('1,234,567.891', 3)).toBe(1_234_567_891n)
  })

  it('writes the decimal mark of the language, whichever mark the keyboard gives', () => {
    expect(cleanAmountInput('0.1', 9, 'en')).toBe('0.1')
    expect(cleanAmountInput('0,1', 9, 'en')).toBe('0.1')
    expect(cleanAmountInput(',5', 9, 'en')).toBe('0.5')
    expect(cleanAmountInput('0,1', 9, 'uk')).toBe('0,1')
    expect(cleanAmountInput('0.1', 9, 'uk')).toBe('0,1')
    expect(cleanAmountInput('.5', 9, 'uk')).toBe('0,5')
    for (const lang of UI_LANGUAGES) {
      for (const typed of ['0.1', '0,1']) expect(cleanAmountInput(typed, 9, lang)).toBe(`0${decimalMark(lang)}1`)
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
    }
  })

  it('reads amounts by the paste rules, and never as a different number', () => {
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
    // One mark, once: the decimal mark, as before.
    expect(read('1,234')).toBe('1|234|mark')
    expect(read('1.5')).toBe('1|5|mark')
    expect(read('0,1')).toBe('0|1|mark')
    expect(read('.5')).toBe('|5|mark')
    expect(read('5.')).toBe('5||mark')
    // The same mark several times: group marks, three digits per group, no decimals.
    expect(read('1,234,567')).toBe('1234567||')
    expect(read('1.234.567')).toBe('1234567||')
    expect(read('1,2,3')).toBeNull()
    expect(read('1.23.456')).toBeNull()
    expect(read('1,,234')).toBeNull()
    expect(read('1,234,')).toBeNull()
    expect(read(',234,567')).toBeNull()
    // Spaces of every width and apostrophes group thousands.
    expect(read('1 234 567')).toBe('1234567||')
    expect(read('1\u00a0234,5')).toBe('1234|5|mark')
    expect(read('1\u2009234.5')).toBe('1234|5|mark')
    expect(read('1\u202f234,5')).toBe('1234|5|mark')
    expect(read("1'234'567.5")).toBe('1234567|5|mark')
    expect(read('1\u2019234.5')).toBe('1234|5|mark')
    expect(read('1 234.567,5')).toBe('1234567|5|mark')
    expect(read('1 23')).toBeNull()
    expect(read('1  234')).toBeNull()
    expect(read('1,5 000')).toBeNull()
    expect(read('1 234,5 6')).toBeNull()
    // Anything else is not an amount.
    for (const text of ['', ' ', 'abc', '1e3', '-1', '+1', '1_000', '١٢٣', '1/2', '0x10', '∞', '1\t234', '1\n234']) {
      expect(read(text)).toBeNull()
    }
  })

  it('shows units as words, never rounded up', () => {
    expect(formatUnits(612_844n, 6)).toBe('0.6128')
    expect(formatUnits(6_128_449n, 6, 'uk')).toBe('6,1284')
    expect(formatUnits(1_234_567_890_000n, 6)).toBe('1,234,567')
    expect(formatUnits(265_548_971_600n, 6, 'uk')).toBe('265 548')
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
