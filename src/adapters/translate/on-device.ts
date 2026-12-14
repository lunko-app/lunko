// The only module that talks to the native translator (modules/translate-native, Google ML Kit
// on Android). Screens use this adapter, so the engine can change without touching them.
import {
  type IdentifiedLanguage,
  type ModelDownload,
  type Translated,
  TranslateNative,
} from '../../../modules/translate-native'

export type { IdentifiedLanguage, ModelDownload, Translated }

function native() {
  if (!TranslateNative) throw new Error('On-device translation is not in this build of the app.')
  return TranslateNative
}

// The phone's language models, read once and kept in memory: every message on screen asks for
// them, and they change only through this adapter. A download, a deletion or a failed
// translation reads them again.
let models: Promise<string[]> | null = null

function forgetModels() {
  models = null
}

function readModels(): Promise<string[]> {
  if (models) return models
  const read = native().downloadedModels()
  models = read
  read.catch(forgetModels)
  return read
}

async function changingModels<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work()
  } finally {
    forgetModels()
  }
}

export const onDeviceTranslation = {
  /** The build contains the translator. */
  isInBuild: (): boolean => TranslateNative !== null,
  /** The phone can run it (Google Play services are present). */
  isAvailable: (): boolean => TranslateNative?.isAvailable() ?? false,
  /** The models on the phone, from memory after the first read. */
  downloadedModels: (): Promise<string[]> => readModels(),
  /** Downloads a language model once; translation then runs on the phone. */
  downloadModel: (language: string, wifiOnly = false): Promise<ModelDownload> =>
    changingModels(() => native().downloadModel(language, wifiOnly)),
  deleteModel: (language: string): Promise<void> => changingModels(() => native().deleteModel(language)),
  /** Fails when a model is missing; it never downloads one by itself. */
  translate: async (text: string, source: string, target: string): Promise<Translated> => {
    try {
      return await native().translate(text, source, target)
    } catch (error) {
      // A model may have gone since the list was read: the next message reads the list again.
      forgetModels()
      throw error
    }
  },
  identifyLanguage: (text: string): Promise<IdentifiedLanguage> => native().identifyLanguage(text),
  /** Closes the warm translators: the next translation measures a cold start. */
  releaseTranslators: (): void => TranslateNative?.releaseTranslators(),
}
