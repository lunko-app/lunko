import { decimalMark, groupMark } from '@/i18n/format'
import type { UiLanguage } from '@/i18n/language'

// A SOL balance as people read it: whole SOL grouped, at most four decimals, cut and never rounded
// up — a balance is never shown larger than it is.

const LAMPORTS_PER_SOL = 1_000_000_000n
const THIN = ' '
const SHOWN_DECIMALS = 4

export function formatSol(lamports: bigint, lang: UiLanguage = 'en'): string {
  const negative = lamports < 0n
  const value = negative ? -lamports : lamports
  const whole = value / LAMPORTS_PER_SOL
  const fraction = (value % LAMPORTS_PER_SOL).toString().padStart(9, '0').slice(0, SHOWN_DECIMALS).replace(/0+$/, '')
  const point = decimalMark(lang)
  if (whole === 0n && fraction === '' && value > 0n) return `< 0${point}0001 SOL`
  const grouped = whole.toString().replace(/\B(?=(\d{3})+(?!\d))/g, groupMark(lang, THIN))
  return `${negative ? '−' : ''}${grouped}${fraction ? `${point}${fraction}` : ''} SOL`
}

/** A cost in SOL to the last lamport: a network fee is shown exactly, never cut (M-07). */
export function formatSolExact(lamports: bigint, lang: UiLanguage = 'en'): string {
  const whole = lamports / LAMPORTS_PER_SOL
  const fraction = (lamports % LAMPORTS_PER_SOL).toString().padStart(9, '0').replace(/0+$/, '')
  const point = decimalMark(lang)
  const grouped = whole.toString().replace(/\B(?=(\d{3})+(?!\d))/g, groupMark(lang, THIN))
  return `${grouped}${fraction ? `${point}${fraction}` : ''} SOL`
}

/** The balance in SOL as a decimal string, for an estimate in the person's currency. */
export function solAmount(lamports: bigint): string {
  const whole = lamports / LAMPORTS_PER_SOL
  const fraction = (lamports % LAMPORTS_PER_SOL).toString().padStart(9, '0').replace(/0+$/, '')
  return fraction ? `${whole}.${fraction}` : whole.toString()
}
