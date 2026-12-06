import { describe, expect, it } from '@jest/globals'
import { languageName, readerLanguageFrom } from './reader-language'

describe('reader language', () => {
  it('takes the language of the phone', () => {
    expect(readerLanguageFrom('uk-UA')).toBe('uk')
    expect(readerLanguageFrom('en_US')).toBe('en')
    expect(readerLanguageFrom('ja-JP')).toBe('ja')
  })

  it('maps old codes and falls back to English', () => {
    expect(readerLanguageFrom('nb-NO')).toBe('no')
    expect(readerLanguageFrom('iw-IL')).toBe('he')
    expect(readerLanguageFrom('xx-YY')).toBe('en')
    expect(readerLanguageFrom(undefined)).toBe('en')
  })

  it('names languages for the reader', () => {
    expect(languageName('ja')).toBe('Japanese')
    expect(languageName('ga')).toBe('GA')
  })
})
