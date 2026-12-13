// The web and desktop twin of ./on-device.ts. The computer has no on-device translator yet, so this
// adapter says so plainly: nothing is translated, nothing is downloaded and no text ever leaves the
// window. A private message is never sent to an outside translation service in its place.
import type { IdentifiedLanguage, ModelDownload, Translated } from '../../../modules/translate-native'

export type { IdentifiedLanguage, ModelDownload, Translated }

/** Every call that would translate on this surface fails with this error. */
export class TranslationUnavailable extends Error {
  constructor() {
    super('On-device translation is not available on this device yet.')
    this.name = 'TranslationUnavailable'
  }
}

const unavailable = <T>(): Promise<T> => Promise.reject(new TranslationUnavailable())

export const onDeviceTranslation = {
  /** The web build contains no translator. */
  isInBuild: (): boolean => false,
  isAvailable: (): boolean => false,
  downloadedModels: (): Promise<string[]> => Promise.resolve([]),
  downloadModel: (_language: string, _wifiOnly = false): Promise<ModelDownload> => unavailable(),
  /** Nothing was downloaded, so there is nothing to delete. */
  deleteModel: (_language: string): Promise<void> => Promise.resolve(),
  translate: (_text: string, _source: string, _target: string): Promise<Translated> => unavailable(),
  identifyLanguage: (_text: string): Promise<IdentifiedLanguage> => unavailable(),
  releaseTranslators: (): void => undefined,
}
