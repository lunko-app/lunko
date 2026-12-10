import { decimalMark, groupMark, numberMarks } from '@/i18n/format'
import type { UiLanguage } from '@/i18n/languages'

// The person's currency (G-12, C-139): every estimate marked "≈" is written in it. The list holds only
// currencies CoinGecko prices in (`vs_currencies`), so Lunko Edge can answer for each. Until the person
// picks one in Menu, the phone's country chooses: the region of its locale, never its language.

export const FIAT_CURRENCIES = [
  'usd',
  'eur',
  'uah',
  'gbp',
  'pln',
  'try',
  'brl',
  'idr',
  'vnd',
  'czk',
  'inr',
  'jpy',
  'krw',
] as const

export type FiatCurrency = (typeof FIAT_CURRENCIES)[number]

export const FIAT_SYMBOL: Record<FiatCurrency, string> = {
  brl: 'R$',
  czk: 'Kč',
  eur: '€',
  gbp: '£',
  idr: 'Rp',
  inr: '₹',
  jpy: '¥',
  krw: '₩',
  pln: 'zł',
  try: '₺',
  uah: '₴',
  usd: '$',
  vnd: '₫',
}

/** The English name, the second line of Menu's list, as the language list has it. */
export const FIAT_NAME: Record<FiatCurrency, string> = {
  brl: 'Brazilian real',
  czk: 'Czech koruna',
  eur: 'Euro',
  gbp: 'British pound',
  idr: 'Indonesian rupiah',
  inr: 'Indian rupee',
  jpy: 'Japanese yen',
  krw: 'South Korean won',
  pln: 'Polish złoty',
  try: 'Turkish lira',
  uah: 'Ukrainian hryvnia',
  usd: 'US dollar',
  vnd: 'Vietnamese dong',
}

/** Currencies people count in whole units: no cents after a yen or a dong. */
const WHOLE: ReadonlySet<FiatCurrency> = new Set<FiatCurrency>(['idr', 'jpy', 'krw', 'vnd'])

export function isFiatCurrency(code: unknown): code is FiatCurrency {
  return typeof code === 'string' && (FIAT_CURRENCIES as readonly string[]).includes(code)
}

/** "$ USD", "₴ UAH": the currency as Menu shows it. */
export function fiatLabel(currency: FiatCurrency): string {
  return `${FIAT_SYMBOL[currency]} ${currency.toUpperCase()}`
}

// The euro area and the places that pay in euros without a currency of their own.
const EURO = new Set('AD AT BE BG CY DE EE ES FI FR GR HR IE IT LT LU LV MC ME MT NL PT SI SK SM VA XK'.split(' '))

const BY_REGION: Record<string, FiatCurrency> = {
  BR: 'brl',
  CZ: 'czk',
  GB: 'gbp',
  ID: 'idr',
  IN: 'inr',
  JP: 'jpy',
  KR: 'krw',
  PL: 'pln',
  TR: 'try',
  UA: 'uah',
  US: 'usd',
  VN: 'vnd',
}

/** The country of a locale tag: "uk-UA" → "UA", "sr-Latn-RS" → "RS"; null when the tag names none. */
export function regionOf(locale: string | undefined): string | null {
  for (const part of (locale ?? '').split(/[-_]/).slice(1)) {
    // A one-letter part opens an extension ("-u-…"): no region comes after it.
    if (part.length === 1) return null
    if (/^[A-Za-z]{2}$/.test(part)) return part.toUpperCase()
    if (/^\d{3}$/.test(part)) return null
  }
  return null
}

/** The currency of a country: the hryvnia in Ukraine, the euro in the euro area, the dollar elsewhere. */
export function currencyForRegion(region: string | null): FiatCurrency {
  if (!region) return 'usd'
  if (EURO.has(region)) return 'eur'
  return BY_REGION[region] ?? 'usd'
}

function phoneLocale(): string | undefined {
  try {
    return Intl.DateTimeFormat().resolvedOptions().locale
  } catch {
    return undefined
  }
}

/** The currency of the phone's country: the default until the person picks one. */
export const PHONE_CURRENCY = currencyForRegion(regionOf(phoneLocale()))

/** The smallest amount worth a line on its own: a cent, or one whole yen, won, dong or rupiah. */
export function fiatMinimum(currency: FiatCurrency): number {
  return WHOLE.has(currency) ? 1 : 0.01
}

/**
 * The digits of an estimate: whole units from a thousand up (and always for the yen, won, dong and rupiah),
 * cents below it, and two significant digits under the smallest coin — never "0,00" for a sum that is not zero.
 */
export function fiatDigits(value: number, currency: FiatCurrency): string {
  if (!Number.isFinite(value) || value <= 0) return '0'
  if (value >= 1000 || (value >= 1 && WHOLE.has(currency))) return value.toFixed(0)
  if (value >= 0.01 && !WHOLE.has(currency)) return value.toFixed(2)
  const digits = Math.min(12, Math.ceil(-Math.log10(value)) + 1)
  return value.toFixed(digits).replace(/0+$/, '').replace(/\.$/, '')
}

const NBSP = ' '
const NNBSP = ' '

/** Where the language puts the sign and the number: "{s}{n}" in English, "{n} {s}" in Ukrainian. */
function moneyPattern(language: UiLanguage): string {
  if (language === 'en') return '{s}{n}'
  if (language === 'uk') return `{n}${NBSP}{s}`
  return numberMarks(language).money
}

/** "₴205.40", "205,40 ₴", "zł 12.50": an amount in the person's currency, with the language's marks. */
export function formatFiat(value: number, currency: FiatCurrency, language: UiLanguage): string {
  const [whole = '0', fraction] = fiatDigits(value, currency).split('.')
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, groupMark(language, NNBSP))
  const number = fraction ? `${grouped}${decimalMark(language)}${fraction}` : grouped
  const symbol = FIAT_SYMBOL[currency]
  let pattern = moneyPattern(language)
  // A sign that meets the digits with a letter ("zł", "Kč", "Rp") stands a space apart, as CLDR writes it.
  if (/\p{L}$/u.test(symbol)) pattern = pattern.replace('{s}{n}', `{s}${NBSP}{n}`)
  if (/^\p{L}/u.test(symbol)) pattern = pattern.replace('{n}{s}', `{n}${NBSP}{s}`)
  return pattern.replace('{s}', () => symbol).replace('{n}', () => number)
}

/** "≈ 205,40 ₴": an estimate, never the amount the person signs (CLAIMS §6). */
export function approxFiat(value: number, currency: FiatCurrency, language: UiLanguage): string {
  return `≈ ${formatFiat(value, currency, language)}`
}
