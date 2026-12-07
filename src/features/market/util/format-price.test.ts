import { describe, expect, it } from '@jest/globals'

import { formatCompact, formatPrice } from './format-price'

describe('market prices', () => {
  it('groups dollars and keeps two decimals above one dollar', () => {
    expect(formatPrice(61.12)).toBe('$61.12')
    expect(formatPrice(97215.5, 'uk')).toBe('$97 215,50')
  })

  it('keeps four significant digits for tiny prices, never an exponent', () => {
    expect(formatPrice(0.000489604348401163)).toBe('$0.0004896')
    expect(formatPrice(0.00000188, 'uk')).toBe('$0,00000188')
    expect(formatPrice(0.5123, 'uk')).toBe('$0,5123')
  })

  it('counts the zeros of a price below a millionth of a dollar, never shows $0', () => {
    expect(formatPrice(0.00000001234)).toBe('$0.0₇1234')
    expect(formatPrice(0.0000000026, 'uk')).toBe('$0,0₈26')
    expect(formatPrice(3.1e-13)).toBe('$0.0₁₂31')
    expect(formatPrice(9.99996e-9)).toBe('$0.0₇1')
  })

  it('says "No data" instead of zero or a guess', () => {
    expect(formatPrice(null, 'uk')).toBe('Немає даних')
    expect(formatCompact(null)).toBe('No data')
  })

  it('shortens big numbers', () => {
    expect(formatCompact(36253420108)).toBe('$36.25B')
    expect(formatCompact(36253420108, 'uk')).toBe('$36,25 млрд')
    expect(formatCompact(590000000, 'en', false)).toBe('590.00M')
  })
})
