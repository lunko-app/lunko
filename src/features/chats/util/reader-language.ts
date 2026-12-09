/**
 * The language a reader reads chats in. Sign-in asks for it (P-02) and offers the language of the
 * phone first, when the on-device translator supports it, otherwise English. The account keeps the
 * choice (`useReaderLanguage`); this file only knows which languages there are.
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

/** The language of this phone, or English: the first choice sign-in offers. */
export const PHONE_READER_LANGUAGE = readerLanguageFrom(phoneLocale())

export function isReaderLanguage(code: string): boolean {
  return SUPPORTED.has(code)
}

const NAMES: Record<string, string> = {
  ar: 'Arabic',
  cs: 'Czech',
  de: 'German',
  en: 'English',
  es: 'Spanish',
  et: 'Estonian',
  fr: 'French',
  hi: 'Hindi',
  id: 'Indonesian',
  it: 'Italian',
  ja: 'Japanese',
  ko: 'Korean',
  lt: 'Lithuanian',
  lv: 'Latvian',
  nl: 'Dutch',
  pl: 'Polish',
  pt: 'Portuguese',
  ru: 'Russian',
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

// Each language in its own name, for the sign-in list.
const OWN_NAMES: Record<string, string> = {
  ar: 'العربية',
  cs: 'Čeština',
  de: 'Deutsch',
  en: 'English',
  es: 'Español',
  et: 'Eesti',
  fr: 'Français',
  hi: 'हिन्दी',
  id: 'Bahasa Indonesia',
  it: 'Italiano',
  ja: '日本語',
  ko: '한국어',
  lt: 'Lietuvių',
  lv: 'Latviešu',
  nl: 'Nederlands',
  pl: 'Polski',
  pt: 'Português',
  ru: 'Русский',
  sv: 'Svenska',
  th: 'ไทย',
  tr: 'Türkçe',
  uk: 'Українська',
  vi: 'Tiếng Việt',
  zh: '中文',
}

export function languageOwnName(code: string): string {
  return OWN_NAMES[code] ?? languageName(code)
}

/** The languages sign-in offers: the phone's language first, then English, Ukrainian and the rest. */
export function signInLanguages(phone: string = PHONE_READER_LANGUAGE): string[] {
  const order = ['en', 'uk', ...Object.keys(OWN_NAMES).filter((code) => code !== 'en' && code !== 'uk')]
  return [phone, ...order.filter((code) => code !== phone)]
}
