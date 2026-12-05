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

export const onDeviceTranslation = {
  /** The build contains the translator. */
  isInBuild: (): boolean => TranslateNative !== null,
  /** The phone can run it (Google Play services are present). */
  isAvailable: (): boolean => TranslateNative?.isAvailable() ?? false,
  downloadedModels: (): Promise<string[]> => native().downloadedModels(),
  /** Downloads a language model once; translation then runs on the phone. */
  downloadModel: (language: string, wifiOnly = false): Promise<ModelDownload> =>
    native().downloadModel(language, wifiOnly),
  deleteModel: (language: string): Promise<void> => native().deleteModel(language),
  /** Fails when a model is missing; it never downloads one by itself. */
  translate: (text: string, source: string, target: string): Promise<Translated> =>
    native().translate(text, source, target),
  identifyLanguage: (text: string): Promise<IdentifiedLanguage> => native().identifyLanguage(text),
  /** Closes the warm translators: the next translation measures a cold start. */
  releaseTranslators: (): void => TranslateNative?.releaseTranslators(),
}
