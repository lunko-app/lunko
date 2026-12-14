import { describe, expect, it } from '@jest/globals'

import {
  HANDLE_PATTERN,
  handleProblem,
  handleVariants,
  knownHandleProblem,
  NEW_HANDLE_PATTERN,
  normalizeHandle,
  problemOfRule,
} from './handle'

describe('knownHandleProblem: the form a search accepts', () => {
  it('passes every handle Edge knows, those claimed before the newer rules too', () => {
    for (const handle of ['anna_k', '1anna', 'anna__k', 'anna_', 'a'.repeat(20)]) {
      expect(knownHandleProblem(handle)).toBeNull()
    }
  })

  it('names the problem with the sign-in’s rules for a form no handle has', () => {
    expect(knownHandleProblem('')).toBe('empty')
    expect(knownHandleProblem('ann')).toBe('too_short')
    expect(knownHandleProblem('a'.repeat(21))).toBe('too_long')
    expect(knownHandleProblem('anna-k')).toBe('characters')
    expect(knownHandleProblem('анна')).toBe('characters')
  })
})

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

  it('asks a new handle to start with a letter, keep _ apart and not end with _, as Edge does', () => {
    expect(handleProblem('1anna')).toBe('start')
    expect(handleProblem('_anna')).toBe('start')
    expect(handleProblem('an__na')).toBe('double_underscore')
    expect(handleProblem('anna_')).toBe('end')
  })

  it('names the first rule in Edge’s order: characters, length, start, two _, end', () => {
    expect(handleProblem('1anna.k')).toBe('characters')
    expect(handleProblem('1an')).toBe('too_short')
    expect(handleProblem('1an__na_')).toBe('start')
    expect(handleProblem('an__na_')).toBe('double_underscore')
  })
})

/** Every string of `alphabet` with a length in `lengths`. */
function strings(alphabet: string, lengths: number[]): string[] {
  const out: string[] = []
  const grow = (prefix: string, length: number) => {
    if (prefix.length === length) return void out.push(prefix)
    for (const char of alphabet) grow(prefix + char, length)
  }
  for (const length of lengths) grow('', length)
  return out
}

describe('NEW_HANDLE_PATTERN', () => {
  it('takes exactly the handles handleProblem lets through', () => {
    const corpus = [
      ...strings('a1_', [0, 1, 2, 3, 4, 5, 6]),
      ...['a'.repeat(19), 'a'.repeat(20), 'a'.repeat(21), `a${'_1'.repeat(9)}b`, `a${'1'.repeat(19)}`],
    ]
    for (const handle of corpus)
      expect([handle, NEW_HANDLE_PATTERN.test(handle)]).toEqual([handle, handleProblem(handle) === null])
  })

  it('leaves handles claimed before the newer rules to HANDLE_PATTERN, which still knows them', () => {
    for (const handle of ['1anna', '_anna', 'an__na', 'anna_']) {
      expect(handle).toMatch(HANDLE_PATTERN)
      expect(handle).not.toMatch(NEW_HANDLE_PATTERN)
    }
  })
})

describe('problemOfRule', () => {
  it('reads the rule Edge names when it refuses a handle', () => {
    expect(problemOfRule('start', '1anna')).toBe('start')
    expect(problemOfRule('double_underscore', 'an__na')).toBe('double_underscore')
    expect(problemOfRule('end', 'anna_')).toBe('end')
    expect(problemOfRule('characters', 'anna.k')).toBe('characters')
    expect(problemOfRule('length', 'abc')).toBe('too_short')
    expect(problemOfRule('length', 'a'.repeat(21))).toBe('too_long')
  })

  it('knows no problem for a rule this version has not met, so the screen says it in general words', () => {
    expect(problemOfRule('shape', 'anna')).toBeNull()
    expect(problemOfRule(undefined, 'anna')).toBeNull()
    expect(problemOfRule(42, 'anna')).toBeNull()
  })
})

describe('handleVariants', () => {
  it('gives distinct variants that can be claimed and differ from the taken handle', () => {
    let seed = 0
    const random = () => (seed = (seed * 9301 + 49297) % 233280) / 233280
    const variants = handleVariants('a'.repeat(20), 6, random)

    expect(variants.length).toBeGreaterThan(0)
    expect(new Set(variants).size).toBe(variants.length)
    for (const variant of variants) {
      expect(variant).toMatch(NEW_HANDLE_PATTERN)
      expect(variant).not.toBe('a'.repeat(20))
    }
  })

  it('never offers a variant with two _ in a row when the shortened handle ends with _', () => {
    // Cut to 17 characters for `_` and two digits, this handle ends with `_`: `…p__42` breaks Edge's rule.
    const variants = handleVariants('abcdefghijklmnop_qrs', 6, () => 0.42)

    expect(variants.length).toBeGreaterThan(0)
    for (const variant of variants) {
      expect(variant).toMatch(NEW_HANDLE_PATTERN)
      expect(variant).not.toContain('__')
    }
  })

  it('keeps short handles whole and adds digits', () => {
    const variants = handleVariants('anna', 2, () => 0.42)

    expect(variants).toContain('anna_42')
    expect(variants).toContain('anna420')
  })
})
