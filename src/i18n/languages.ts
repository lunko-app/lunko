// The interface languages (DECISIONS G-12) and the tag Intl writes each with. Constants only, so
// every i18n module can import them without an import cycle.

/** The languages the dictionaries next to the screens are written in (`*-copy.ts`). */
export type SourceLanguage = 'uk' | 'en'

/** Every interface language, in the order the store and the site list them. */
export const UI_LANGUAGES = [
  'en',
  'uk',
  'ru',
  'pl',
  'lt',
  'lv',
  'et',
  'de',
  'fr',
  'es',
  'pt',
  'tr',
  'id',
  'vi',
] as const

export type UiLanguage = (typeof UI_LANGUAGES)[number]

/** The languages that live in a catalog file in src/i18n/catalogs rather than next to the screens. */
export type CatalogLanguage = Exclude<UiLanguage, SourceLanguage>

/** The tag dates and numbers are written with. Portuguese is Brazilian Portuguese. */
export const LANGUAGE_TAG: Record<UiLanguage, string> = {
  de: 'de-DE',
  en: 'en-US',
  es: 'es-ES',
  et: 'et-EE',
  fr: 'fr-FR',
  id: 'id-ID',
  lt: 'lt-LT',
  lv: 'lv-LV',
  pl: 'pl-PL',
  pt: 'pt-BR',
  ru: 'ru-RU',
  tr: 'tr-TR',
  uk: 'uk-UA',
  vi: 'vi-VN',
}

/** Each language by its own name, for the language list. */
export const OWN_NAME: Record<UiLanguage, string> = {
  de: 'Deutsch',
  en: 'English',
  es: 'Español',
  et: 'Eesti',
  fr: 'Français',
  id: 'Bahasa Indonesia',
  lt: 'Lietuvių',
  lv: 'Latviešu',
  pl: 'Polski',
  pt: 'Português (Brasil)',
  ru: 'Русский',
  tr: 'Türkçe',
  uk: 'Українська',
  vi: 'Tiếng Việt',
}

export function isUiLanguage(code: string): code is UiLanguage {
  return (UI_LANGUAGES as readonly string[]).includes(code)
}

/** The interface language for a reader language: itself when the app speaks it, English otherwise. */
export function toUiLanguage(readerLanguage: string): UiLanguage {
  return isUiLanguage(readerLanguage) ? readerLanguage : 'en'
}
