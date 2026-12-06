/**
 * The language a reader reads chats in: the language of their phone, when the on-device translator
 * supports it, otherwise English. Until sign-in asks for it (P-02), this is the one place that
 * decides it, so every reader sees incoming texts in their own language.
 */

// Languages of Google ML Kit on-device translation (TranslateLanguage).
const SUPPORTED = new Set(
  (
    'af ar be bg bn ca cs cy da de el en eo es et fa fi fr ga gl gu he hi hr ht hu id is it ja ka kn ko ' +
    'lt lv mk mr ms mt nl no pl pt ro ru sk sl sq sv sw ta te th tl tr uk ur vi zh'
  ).split(' '),
)

// Old or regional codes that a phone may report for the same language.
const ALIASES: Record<string, string> = { fil: 'tl', in: 'id', iw: 'he', nb: 'no', nn: 'no' }

export function readerLanguageFrom(locale: string | undefined): string {
  const base = (locale ?? '').toLowerCase().split(/[-_]/)[0] ?? ''
  const code = ALIASES[base] ?? base
  return SUPPORTED.has(code) ? code : 'en'
}

function phoneLocale(): string | undefined {
  try {
    return Intl.DateTimeFormat().resolvedOptions().locale
  } catch {
    return undefined
  }
}

export const READER_LANGUAGE = readerLanguageFrom(phoneLocale())

const NAMES: Record<string, string> = {
  ar: 'Arabic',
  cs: 'Czech',
  de: 'German',
  en: 'English',
  es: 'Spanish',
  fr: 'French',
  hi: 'Hindi',
  id: 'Indonesian',
  it: 'Italian',
  ja: 'Japanese',
  ko: 'Korean',
  nl: 'Dutch',
  pl: 'Polish',
  pt: 'Portuguese',
  sv: 'Swedish',
  th: 'Thai',
  tr: 'Turkish',
  uk: 'Ukrainian',
  vi: 'Vietnamese',
  zh: 'Chinese',
}

export function languageName(code: string): string {
  return NAMES[code] ?? code.toUpperCase()
}
