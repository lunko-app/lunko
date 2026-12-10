import { beforeEach, describe, expect, it, jest } from '@jest/globals'

import {
  forgetTranslations,
  type Remembered,
  rememberedTranslation,
  rememberTranslation,
  TRANSLATIONS_KEPT,
  translateOnce,
} from './translation-cache'

const done = (text: string): Remembered => ({ ms: 5, source: 'ja', text })

describe('translation cache', () => {
  beforeEach(() => forgetTranslations())

  it('does not run the translator the second time the same text is shown', async () => {
    const translate = jest.fn(() => Promise.resolve(done('0.001 SOL Будь ласка, надішліть мені.')))
    const first = await translateOnce('0.001 SOL を送ってください。', 'uk', translate)
    const second = await translateOnce('0.001 SOL を送ってください。', 'uk', translate)
    expect(translate).toHaveBeenCalledTimes(1)
    expect(second).toEqual(first)
    expect(rememberedTranslation('0.001 SOL を送ってください。', 'uk')).toEqual(first)
  })

  it('keeps a translation per reader language', async () => {
    const translate = jest.fn((text: string) => Promise.resolve(done(text)))
    await translateOnce('こんにちは', 'uk', () => translate('Привіт'))
    await translateOnce('こんにちは', 'de', () => translate('Hallo'))
    expect(translate).toHaveBeenCalledTimes(2)
    expect(rememberedTranslation('こんにちは', 'uk')?.text).toBe('Привіт')
    expect(rememberedTranslation('こんにちは', 'de')?.text).toBe('Hallo')
  })

  it('forgets the entry used longest ago past the limit, and keeps one used again', () => {
    for (let n = 0; n < TRANSLATIONS_KEPT; n += 1) rememberTranslation(`text ${n}`, 'uk', done(`текст ${n}`))
    // Shown again: the oldest entry becomes the newest.
    expect(rememberedTranslation('text 0', 'uk')?.text).toBe('текст 0')
    rememberTranslation('one more', 'uk', done('ще один'))
    expect(rememberedTranslation('text 0', 'uk')?.text).toBe('текст 0')
    expect(rememberedTranslation('text 1', 'uk')).toBeUndefined()
    expect(rememberedTranslation('one more', 'uk')?.text).toBe('ще один')
  })

  it('remembers nothing when the translator fails', async () => {
    const failing = jest.fn(() => Promise.reject(new Error('no model')))
    await expect(translateOnce('hello', 'uk', failing)).rejects.toThrow('no model')
    expect(rememberedTranslation('hello', 'uk')).toBeUndefined()
  })
})
