import type { ChartRange, PricePoint } from '@/features/market/data-access/market-screen'
import { dayAndMonth, monthAndYear } from '@/i18n/format'
import type { UiLanguage } from '@/i18n/language'

// The price chart of an asset page: pure geometry and labels, drawn by the UI with SVG.

export interface ChartPoint {
  x: number
  y: number
  /** Milliseconds since the epoch. */
  at: number
  price: number
}

export interface PriceGeometry {
  line: string
  area: string
  points: ChartPoint[]
}

/** At most `max` points, evenly spaced, always keeping the first and the last. */
export function thinPrices(points: PricePoint[], max: number): PricePoint[] {
  if (points.length <= max || max < 2) return points
  const step = (points.length - 1) / (max - 1)
  return Array.from({ length: max }, (_, index) => points[Math.round(index * step)]).filter(
    (point): point is PricePoint => point !== undefined,
  )
}

/** The line, the area under it and every point's place in a width × height box, inset for the stroke. */
export function priceGeometry(prices: PricePoint[], width: number, height: number, inset = 3): PriceGeometry | null {
  const first = prices[0]
  const last = prices.at(-1)
  if (prices.length < 2 || first === undefined || last === undefined || width <= 2 * inset || height <= 2 * inset) {
    return null
  }
  const values = prices.map(([, price]) => price)
  const low = Math.min(...values)
  const high = Math.max(...values)
  const span = last[0] - first[0]
  const x = (at: number) => inset + (span > 0 ? (at - first[0]) / span : 0) * (width - 2 * inset)
  // A flat price draws a flat line in the middle rather than on an edge.
  const y = (price: number) =>
    high === low ? height / 2 : inset + (1 - (price - low) / (high - low)) * (height - 2 * inset)
  const points = prices.map(([at, price]) => ({ at, price, x: x(at), y: y(price) }))
  const line = `M${points.map((point) => `${point.x.toFixed(1)},${point.y.toFixed(1)}`).join('L')}`
  const lastPoint = points.at(-1) ?? points[0]
  const firstPoint = points[0]
  const area =
    firstPoint && lastPoint ? `${line}L${lastPoint.x.toFixed(1)},${height}L${firstPoint.x.toFixed(1)},${height}Z` : line
  return { area, line, points }
}

/** The point nearest to a finger at `x`. */
export function nearestPoint(points: ChartPoint[], x: number): ChartPoint | null {
  let best: ChartPoint | null = null
  for (const point of points) {
    if (best === null || Math.abs(point.x - x) < Math.abs(best.x - x)) best = point
  }
  return best
}

/** The change from the first to the last price of the period, percent; null when it cannot be told. */
export function periodChange(prices: PricePoint[]): number | null {
  const first = prices[0]?.[1]
  const last = prices.at(-1)?.[1]
  if (first === undefined || last === undefined || first <= 0) return null
  return ((last - first) / first) * 100
}

const MONTHS: Record<'en' | 'uk', readonly string[]> = {
  en: ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'],
  uk: ['січ.', 'лют.', 'бер.', 'квіт.', 'трав.', 'черв.', 'лип.', 'серп.', 'вер.', 'жовт.', 'лист.', 'груд.'],
}

/** The time of a point as the period needs it: "14:05" within a day, "7 груд." or "груд. 2025" beyond. */
export function chartTime(at: number, range: ChartRange, lang: UiLanguage = 'en'): string {
  const date = new Date(at)
  if (range !== '1d' && lang !== 'en' && lang !== 'uk')
    return range === '1y' ? monthAndYear(lang, date) : dayAndMonth(lang, date)
  const month = lang === 'en' || lang === 'uk' ? (MONTHS[lang][date.getMonth()] ?? '') : ''
  if (range === '1d') {
    return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`
  }
  if (range === '1y') return `${month} ${date.getFullYear()}`
  return lang === 'uk' ? `${date.getDate()} ${month}` : `${month} ${date.getDate()}`
}
