import { describe, expect, it } from '@jest/globals'

import { cleanAmountInput, formatUnits, toUnits, unitsToInput } from './swap-amount'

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
    expect(cleanAmountInput('0.12a3', 9)).toBe('0,123')
    expect(cleanAmountInput(',5', 9)).toBe('0,5')
    expect(cleanAmountInput('1,2,3', 9)).toBe('1,23')
    expect(cleanAmountInput('1,23456789', 6)).toBe('1,234567')
    expect(cleanAmountInput('5,', 0)).toBe('5')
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
    expect(unitsToInput(12_000_000n, 6)).toBe('12')
  })
})
