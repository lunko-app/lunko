// How market numbers read on a Living Card. Missing data is "No data", never zero.

export const NO_DATA = 'No data'

const HOUR = 3_600_000
const DAY = 24 * HOUR

/** Cuts instead of rounding up, so a shown amount never crosses a threshold the real one has not. */
function cut(value: number, digits: number): string {
  const factor = 10 ** digits
  return (Math.floor(value * factor + 1e-9) / factor).toFixed(digits)
}

export function formatUsd(value: number | null): string {
  if (value === null) return NO_DATA
  if (value >= 1_000_000_000) return `$${cut(value / 1_000_000_000, 2)}B`
  if (value >= 1_000_000) return `$${cut(value / 1_000_000, 2)}M`
  if (value >= 1_000) return `$${cut(value / 1_000, 1)}K`
  if (value >= 1) return `$${cut(value, 2)}`
  // Long-tail prices: keep four significant digits.
  return `$${value.toPrecision(4)}`
}

export function formatPercent(value: number | null): string {
  return value === null ? NO_DATA : `${value.toFixed(1)}%`
}

export function formatScore(value: number | null): string {
  return value === null ? NO_DATA : `${Math.round(value)} / 100`
}

export function formatCount(value: number | null): string {
  return value === null ? NO_DATA : Math.round(value).toLocaleString('en-US')
}

/** A change in a count with its sign: "+1,134", "−52", "0". */
export function formatSignedCount(value: number): string {
  const sign = value > 0 ? '+' : value < 0 ? '−' : ''
  return `${sign}${Math.abs(Math.round(value)).toLocaleString('en-US')}`
}

/** A pool's age is a lower bound for the token's age, so whole units come with a plus. */
export function formatAge(ms: number | null): string {
  if (ms === null) return NO_DATA
  const hours = Math.floor(ms / HOUR)
  const days = Math.floor(ms / DAY)
  if (hours < 1) return 'Under 1 hour'
  if (days < 1) return `${hours}+ hours`
  if (days < 60) return `${days}+ days`
  if (days < 365) return `${Math.floor(days / 30)}+ months`
  return `${Math.floor(days / 365)}+ years`
}

/** "14:02" in the reader's own clock. */
export function formatClock(iso: string): string {
  return new Date(iso).toLocaleTimeString([], { hour: '2-digit', hour12: false, minute: '2-digit' })
}
