import { describe, expect, it } from '@jest/globals'

import { toWords, wordAccuracy } from './word-accuracy'

describe('toWords', () => {
  it('ignores case, punctuation and the kind of apostrophe', () => {
    expect(toWords('Зустрінемось у кав’ярні, о 7-й!')).toEqual(['зустрінемось', 'у', "кав'ярні", 'о', '7', 'й'])
  })
})

describe('wordAccuracy', () => {
  const reference = 'Привіт, завтра зустрінемось у кав’ярні біля парку о сьомій вечора.'

  it('is exact for the same words', () => {
    const result = wordAccuracy(reference, "привіт завтра зустрінемось у кав'ярні біля парку о сьомій вечора")
    expect(result).toMatchObject({ accuracy: 1, errors: 0, referenceWords: 10, wer: 0 })
  })

  it('counts a substituted, a missing and an extra word', () => {
    const result = wordAccuracy(reference, 'привіт завтра зустрінемося у кав’ярні парку о сьомій вечора дякую')
    expect(result.errors).toBe(3)
    expect(result.wer).toBeCloseTo(0.3)
    expect(result.accuracy).toBeCloseTo(0.7)
  })

  it('never reports accuracy below zero', () => {
    expect(wordAccuracy('так', 'ні ні ні').accuracy).toBe(0)
    expect(wordAccuracy(reference, '').accuracy).toBe(0)
  })
})
