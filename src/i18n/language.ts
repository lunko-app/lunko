import { useReaderLanguage } from '@/features/account/data-access/account-store'
import { translatedCopy } from '@/i18n/copy-registry'
import { type SourceLanguage, toUiLanguage, type UiLanguage } from '@/i18n/languages'

// The app speaks the language the person reads chats in, when it is one of the interface
// languages (DECISIONS G-12); any other reader language gets English. Each feature keeps its
// English and Ukrainian dictionary next to its screens (`*-copy.ts`, the source); every other
// language is one catalog file in src/i18n/catalogs, typed so that a missing line fails the build.
// Terms follow the product glossary.

export {
  type CatalogLanguage,
  isUiLanguage,
  LANGUAGE_TAG,
  OWN_NAME,
  type SourceLanguage,
  toUiLanguage,
  UI_LANGUAGES,
  type UiLanguage,
} from '@/i18n/languages'

export function useUiLanguage(): UiLanguage {
  return toUiLanguage(useReaderLanguage())
}

/** A feature's dictionary in a language: the source for English and Ukrainian, the catalog otherwise. */
export function copyIn<T>(copy: Record<SourceLanguage, T>, language: UiLanguage): T {
  if (language === 'en' || language === 'uk') return copy[language]
  return translatedCopy(copy, language) ?? copy.en
}

/** Picks a feature's dictionary for the current language. */
export function useCopy<T>(copy: Record<SourceLanguage, T>): T {
  return copyIn(copy, useUiLanguage())
}
