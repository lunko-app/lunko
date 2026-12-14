import { beforeEach, describe, expect, it, jest } from '@jest/globals'

const mockNative = {
  deleteModel: jest.fn(() => Promise.resolve()),
  downloadedModels: jest.fn(() => Promise.resolve(['en', 'uk'])),
  downloadModel: jest.fn(() => Promise.resolve({ bytes: 1, mlKitBytes: 1, ms: 1 })),
  identifyLanguage: jest.fn(),
  isAvailable: jest.fn(() => true),
  releaseTranslators: jest.fn(),
  translate: jest.fn(() => Promise.resolve({ ms: 1, text: 'Hi', warm: true })),
}

jest.mock('../../../modules/translate-native', () => ({ TranslateNative: mockNative }))

function adapter() {
  let loaded: typeof import('./on-device') | undefined
  jest.isolateModules(() => {
    loaded = jest.requireActual<typeof import('./on-device')>('./on-device')
  })
  return loaded!.onDeviceTranslation
}

describe('the language models on the phone', () => {
  beforeEach(() => {
    jest.clearAllMocks()
  })

  it('are read from the phone once for every message on screen', async () => {
    const translation = adapter()
    const lists = await Promise.all([1, 2, 3].map(() => translation.downloadedModels()))
    await translation.downloadedModels()

    expect(lists).toEqual([
      ['en', 'uk'],
      ['en', 'uk'],
      ['en', 'uk'],
    ])
    expect(mockNative.downloadedModels).toHaveBeenCalledTimes(1)
  })

  it('are read again after a download, a deletion or a failed translation', async () => {
    const translation = adapter()
    await translation.downloadedModels()
    await translation.downloadModel('de')
    await translation.downloadedModels()
    await translation.deleteModel('de')
    await translation.downloadedModels()
    mockNative.translate.mockImplementationOnce(() => Promise.reject(new Error('model missing')))
    await expect(translation.translate('Привіт', 'uk', 'en')).rejects.toThrow('model missing')
    await translation.downloadedModels()

    expect(mockNative.downloadedModels).toHaveBeenCalledTimes(4)
  })

  it('are read again after a failed read', async () => {
    const translation = adapter()
    mockNative.downloadedModels.mockImplementationOnce(() => Promise.reject(new Error('busy')))
    await expect(translation.downloadedModels()).rejects.toThrow('busy')
    await expect(translation.downloadedModels()).resolves.toEqual(['en', 'uk'])

    expect(mockNative.downloadedModels).toHaveBeenCalledTimes(2)
  })
})
