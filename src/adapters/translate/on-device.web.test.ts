import { afterEach, describe, expect, it, jest } from '@jest/globals'

import { onDeviceTranslation as web, TranslationUnavailable } from './on-device.web'

// The phone's adapter by its own file: a web resolver would answer './on-device' with this twin.
const { onDeviceTranslation: phone } = jest.requireActual<typeof import('./on-device')>('./on-device')

describe('translation on the computer', () => {
  const realFetch = globalThis.fetch
  afterEach(() => {
    globalThis.fetch = realFetch
  })

  it('has the same calls as the phone adapter', () => {
    expect(Object.keys(web).sort()).toEqual(Object.keys(phone).sort())
  })

  it('says plainly that it is not available, and never sends a text anywhere', async () => {
    const fetchSpy = jest.fn(() => Promise.reject(new Error('no network in this test')))
    globalThis.fetch = fetchSpy as unknown as typeof fetch

    expect(web.isInBuild()).toBe(false)
    expect(web.isAvailable()).toBe(false)
    await expect(web.translate('Привіт', 'uk', 'en')).rejects.toBeInstanceOf(TranslationUnavailable)
    await expect(web.identifyLanguage('Привіт')).rejects.toBeInstanceOf(TranslationUnavailable)
    await expect(web.downloadModel('uk')).rejects.toBeInstanceOf(TranslationUnavailable)
    await expect(web.downloadedModels()).resolves.toEqual([])
    await expect(web.deleteModel('uk')).resolves.toBeUndefined()
    expect(web.releaseTranslators()).toBeUndefined()
    expect(fetchSpy).not.toHaveBeenCalled()
  })
})
