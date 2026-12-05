import { requireOptionalNativeModule } from 'expo'

export interface ModelDownload {
  /** Time the download took. */
  ms: number
  /** Change of the app's storage across the download: the model's size on the phone. */
  bytes: number
  /** Everything ML Kit stores for the app after the download. */
  mlKitBytes: number
}

export interface Translated {
  text: string
  ms: number
  /** False for the first call of a language pair: it includes opening the translator. */
  warm: boolean
}

export interface IdentifiedLanguage {
  /** BCP-47 code, or "und" when the language is unclear. */
  language: string
  ms: number
}

interface TranslateNativeModule {
  isAvailable(): boolean
  downloadedModels(): Promise<string[]>
  downloadModel(language: string, wifiOnly: boolean): Promise<ModelDownload>
  deleteModel(language: string): Promise<void>
  translate(text: string, source: string, target: string): Promise<Translated>
  identifyLanguage(text: string): Promise<IdentifiedLanguage>
  releaseTranslators(): void
}

/** The native module, or null in a build without it (web, tests, an old development client). */
export const TranslateNative = requireOptionalNativeModule<TranslateNativeModule>('TranslateNative')
