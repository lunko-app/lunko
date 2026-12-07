import { useReaderLanguage } from '@/features/account/data-access/account-store'

// The app speaks the language the person reads chats in: Ukrainian when that is Ukrainian,
// otherwise English. Each feature keeps its own typed dictionary next to its screens; terms
// follow the product glossary.

export type UiLanguage = 'uk' | 'en'

export function toUiLanguage(readerLanguage: string): UiLanguage {
  return readerLanguage === 'uk' ? 'uk' : 'en'
}

export function useUiLanguage(): UiLanguage {
  return toUiLanguage(useReaderLanguage())
}

/** Picks a feature's dictionary for the current language. */
export function useCopy<T>(copy: Record<UiLanguage, T>): T {
  return copy[useUiLanguage()]
}
