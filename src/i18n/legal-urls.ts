import Constants from 'expo-constants'

import { toUiLanguage, type UiLanguage } from '@/i18n/languages'

export type LegalDocumentKind = 'terms' | 'privacy'

const DEFAULT_SITE_ORIGIN = 'https://lunko.app'

function resolveSiteOrigin(overrideOrigin?: string): string {
  const raw =
    overrideOrigin ??
    (Constants.expoConfig?.extra as { identityUri?: string } | undefined)?.identityUri ??
    DEFAULT_SITE_ORIGIN
  try {
    const url = new URL(raw)
    if (url.protocol === 'https:') return url.origin
  } catch {
    // Fall back to canonical https origin.
  }
  return DEFAULT_SITE_ORIGIN
}

export function legalPath(kind: LegalDocumentKind, language: string): string {
  const ui: UiLanguage = toUiLanguage(language)
  return ui === 'en' ? `/${kind}/` : `/${ui}/${kind}/`
}

export function legalUrl(kind: LegalDocumentKind, language: string, overrideOrigin?: string): string {
  return `${resolveSiteOrigin(overrideOrigin)}${legalPath(kind, language)}`
}
