import { describe, expect, it } from '@jest/globals'

import { isPinShape, isTooClose, isTooSimple } from './pin-rules'

describe('the PIN shape', () => {
  it('takes exactly six digits', () => {
    expect(isPinShape('480913')).toBe(true)
    for (const pin of ['48091', '4809133', '48 913', '48091a', '٤٨٠٩١٣', '']) expect(isPinShape(pin)).toBe(false)
  })
})

describe('a PIN that is easy to guess', () => {
  it.each([
    '000000',
    '777777',
    '123456',
    '012345',
    '456789',
    '654321',
    '987654',
    '121212',
    '909090',
    '123123',
    '480480',
  ])('refuses %s', (pin) => expect(isTooSimple(pin)).toBe(true))

  it.each(['480913', '135792', '112358', '102938', '271828', '123465'])('takes %s', (pin) =>
    expect(isTooSimple(pin)).toBe(false),
  )

  it('refuses anything that is not six digits', () => {
    expect(isTooSimple('12345')).toBe(true)
  })
})

describe('a duress PIN too close to the PIN', () => {
  const pin = '480913'

  it('refuses the PIN itself, one digit off and two neighbours swapped', () => {
    expect(isTooClose('480913', pin)).toBe(true)
    expect(isTooClose('480914', pin)).toBe(true)
    expect(isTooClose('580913', pin)).toBe(true)
    expect(isTooClose('840913', pin)).toBe(true)
    expect(isTooClose('480931', pin)).toBe(true)
  })

  it('takes two digits off, a swap of distant digits and a different code', () => {
    expect(isTooClose('481914', pin)).toBe(false)
    expect(isTooClose('380914', pin)).toBe(false)
    expect(isTooClose('380948', pin)).toBe(false)
    expect(isTooClose('319084', pin)).toBe(false)
    expect(isTooClose('580914', pin)).toBe(false)
  })
})
