import { describe, expect, it } from '@jest/globals'

import { HANDLE_PATTERN, handleProblem, handleVariants, normalizeHandle } from './handle'

describe('normalizeHandle', () => {
  it('reads the handle the way Lunko Edge does', () => {
    expect(normalizeHandle('  @Lunko_Fan1 ')).toBe('lunko_fan1')
    expect(normalizeHandle('ANNA')).toBe('anna')
  })
})

describe('handleProblem', () => {
  it('accepts latin letters, digits and _ with 4 to 20 characters', () => {
    expect(handleProblem('anna')).toBeNull()
    expect(handleProblem('fan_2026')).toBeNull()
    expect(handleProblem('a'.repeat(20))).toBeNull()
  })

  it('names what to change for a short, long, empty or non-latin handle', () => {
    expect(handleProblem('')).toBe('empty')
    expect(handleProblem('abc')).toBe('too_short')
    expect(handleProblem('a'.repeat(21))).toBe('too_long')
    expect(handleProblem('лунко')).toBe('characters')
    expect(handleProblem('anna.k')).toBe('characters')
    expect(handleProblem('anna k')).toBe('characters')
  })
})

describe('handleVariants', () => {
  it('gives distinct variants that fit the format and differ from the taken handle', () => {
    let seed = 0
    const random = () => (seed = (seed * 9301 + 49297) % 233280) / 233280
    const variants = handleVariants('a'.repeat(20), 6, random)

    expect(variants.length).toBeGreaterThan(0)
    expect(new Set(variants).size).toBe(variants.length)
    for (const variant of variants) {
      expect(variant).toMatch(HANDLE_PATTERN)
      expect(variant).not.toBe('a'.repeat(20))
    }
  })

  it('keeps short handles whole and adds digits', () => {
    const variants = handleVariants('anna', 2, () => 0.42)

    expect(variants).toContain('anna_42')
    expect(variants).toContain('anna420')
  })
})
