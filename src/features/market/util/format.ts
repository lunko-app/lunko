import { decimalMark, formatWords, groupMark, localPercent } from '@/i18n/format'
import type { UiLanguage } from '@/i18n/language'

// How market numbers read on a Living Card, in English or Ukrainian. Missing data is "No data" /
// "Немає даних", never zero. Ukrainian groups thousands with a narrow space, uses a decimal comma
// and puts a space before the per cent sign ("−6,2 %").

export const NO_DATA = 'No data'
const NO_DATA_UK = 'Немає даних'

export function noData(lang: UiLanguage = 'en'): string {
  return lang === 'uk' ? NO_DATA_UK : lang === 'en' ? NO_DATA : formatWords(lang).noData
}

const HOUR = 3_600_000
const DAY = 24 * HOUR
const THIN = ' '

/** Cuts instead of rounding up, so a shown amount never crosses a threshold the real one has not. */
function cut(value: number, digits: number): string {
  const factor = 10 ** digits
  return (Math.floor(value * factor + 1e-9) / factor).toFixed(digits)
}

function decimal(text: string, lang: UiLanguage): string {
  return lang === 'en' ? text : text.replace('.', decimalMark(lang))
}

/** Whole numbers with thousands grouped: "1,015,134" or "1 015 134". */
export function groupDigits(value: number, lang: UiLanguage = 'en'): string {
  const digits = Math.abs(Math.round(value)).toString()
  const grouped = digits.replace(/\B(?=(\d{3})+(?!\d))/g, groupMark(lang, THIN))
  return value < 0 ? `−${grouped}` : grouped
}

const UNITS = {
  en: { billion: 'B', million: 'M', thousand: 'K' },
  uk: { billion: `${THIN}млрд`, million: `${THIN}млн`, thousand: `${THIN}тис.` },
} as const

export function formatUsd(value: number | null, lang: UiLanguage = 'en'): string {
  if (value === null) return noData(lang)
  const unit = lang === 'en' || lang === 'uk' ? UNITS[lang] : formatWords(lang).units
  if (value >= 1_000_000_000) return `$${decimal(cut(value / 1_000_000_000, 2), lang)}${unit.billion}`
  if (value >= 1_000_000) return `$${decimal(cut(value / 1_000_000, 2), lang)}${unit.million}`
  if (value >= 1_000) return `$${decimal(cut(value / 1_000, 1), lang)}${unit.thousand}`
  if (value >= 1) return `$${decimal(cut(value, 2), lang)}`
  // Long-tail prices: keep four significant digits.
  return `$${decimal(value.toPrecision(4), lang)}`
}

export function formatPercent(value: number | null, lang: UiLanguage = 'en'): string {
  if (value === null) return noData(lang)
  if (lang === 'en') return `${value.toFixed(1)}%`
  if (lang === 'uk') return `${decimal(value.toFixed(1), lang)}${THIN}%`
  return localPercent(decimal(value.toFixed(1), lang), lang)
}

/**
 * A small percent with up to two decimals, for a swap's limits: "0.5%", "0.05%" / "0,5 %"; above zero but under
 * 0.01 it reads "<0.01%", so a tiny figure never shows as none.
 */
export function formatFinePercent(value: number, lang: UiLanguage = 'en'): string {
  const size = Math.abs(value)
  const tiny = size > 0 && size < 0.01
  const shown = decimal(tiny ? '0.01' : String(Number(size.toFixed(2))), lang)
  const less = tiny ? '<' : ''
  if (lang === 'en') return `${less}${shown}%`
  if (lang === 'uk') return `${less}${shown}${THIN}%`
  return `${less}${localPercent(shown, lang)}`
}

/** A signed change: "+7.0%", "−2.4%" / "+7,0 %", "−2,4 %". */
export function formatChange(value: number | null, lang: UiLanguage = 'en'): string {
  if (value === null) return noData(lang)
  const sign = value > 0 ? '+' : value < 0 ? '−' : ''
  return `${sign}${formatPercent(Math.abs(value), lang)}`
}

export function formatScore(value: number | null, lang: UiLanguage = 'en'): string {
  return value === null ? noData(lang) : `${Math.round(value)} / 100`
}

export function formatCount(value: number | null, lang: UiLanguage = 'en'): string {
  return value === null ? noData(lang) : groupDigits(value, lang)
}

/** A change in a count with its sign: "+1,134", "−52", "0". */
export function formatSignedCount(value: number, lang: UiLanguage = 'en'): string {
  const sign = value > 0 ? '+' : value < 0 ? '−' : ''
  return `${sign}${groupDigits(Math.abs(value), lang)}`
}

/** A pool's age is a lower bound for the token's age, so whole units come with a plus. */
export function formatAge(ms: number | null, lang: UiLanguage = 'en'): string {
  if (ms === null) return noData(lang)
  const hours = Math.floor(ms / HOUR)
  const days = Math.floor(ms / DAY)
  if (lang === 'uk') {
    if (hours < 1) return 'Менше години'
    if (days < 1) return `${hours}+ год`
    if (days < 60) return `${days}+ дн.`
    if (days < 365) return `${Math.floor(days / 30)}+ міс.`
    return `${Math.floor(days / 365)}+ р.`
  }
  if (lang !== 'en') {
    const age = formatWords(lang).age
    if (hours < 1) return age.underHour
    if (days < 1) return age.hours(hours)
    if (days < 60) return age.days(days)
    if (days < 365) return age.months(Math.floor(days / 30))
    return age.years(Math.floor(days / 365))
  }
  if (hours < 1) return 'Under 1 hour'
  if (days < 1) return `${hours}+ hours`
  if (days < 60) return `${days}+ days`
  if (days < 365) return `${Math.floor(days / 30)}+ months`
  return `${Math.floor(days / 365)}+ years`
}

/** "14:02" in the reader's own clock. */
export function formatClock(iso: string): string {
  const date = new Date(iso)
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`
}
