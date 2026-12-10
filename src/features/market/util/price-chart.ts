import type { ChartRange, PricePoint } from '@/features/market/data-access/market-screen'
import { dayAndMonth, fullDate, monthAndYear } from '@/i18n/format'
import type { UiLanguage } from '@/i18n/language'

// The chart of an asset page (T-219): pure geometry and labels, drawn by the UI with SVG. A line
// for price, market cap or volume, candles for price, bars for volume; the highest and the lowest
// point of the range are found here so the UI can mark them with their figures.

export interface ChartPoint {
  x: number
  y: number
  /** Milliseconds since the epoch. */
  at: number
  /** The value at this point: a price, a market cap or a volume, in US dollars. */
  price: number
}

export interface PriceGeometry {
  line: string
  area: string
  points: ChartPoint[]
  high: ChartPoint
  low: ChartPoint
}

/** A price candle: its time (ms) and open, high, low and close in US dollars. */
export interface Candle {
  at: number
  open: number
  high: number
  low: number
  close: number
}

export interface CandleShape {
  at: number
  candle: Candle
  /** The candle's centre. */
  x: number
  width: number
  bodyTop: number
  bodyBottom: number
  wickTop: number
  wickBottom: number
  /** A rise is drawn hollow, a fall filled: the shape tells them apart, not the colour alone. */
  up: boolean
}

export interface CandleGeometry {
  candles: CandleShape[]
  /** The highest high and the lowest low, where their figures go. */
  high: ChartPoint
  low: ChartPoint
}

export interface BarShape {
  at: number
  value: number
  x: number
  width: number
  top: number
}

export interface BarGeometry {
  bars: BarShape[]
  /** The tallest bar: the only one with its figure. */
  peak: BarShape
}

const HOUR = 3_600_000
const DAY = 24 * HOUR

/** At most `max` points, evenly spaced, always keeping the first and the last. */
export function thinPrices(points: PricePoint[], max: number): PricePoint[] {
  if (points.length <= max || max < 2) return points
  const step = (points.length - 1) / (max - 1)
  return Array.from({ length: max }, (_, index) => points[Math.round(index * step)]).filter(
    (point): point is PricePoint => point !== undefined,
  )
}

/** At most `max` candles: neighbours merge into one, open of the first, close of the last. */
export function thinCandles(candles: Candle[], max: number): Candle[] {
  if (candles.length <= max || max < 1) return candles
  const size = Math.ceil(candles.length / max)
  const merged: Candle[] = []
  // Groups are counted from the newest candle, so the last candle stays whole and current.
  for (let end = candles.length; end > 0; end -= size) {
    const group = candles.slice(Math.max(0, end - size), end)
    const first = group[0]
    const last = group.at(-1)
    if (!first || !last) continue
    merged.unshift({
      at: last.at,
      close: last.close,
      high: Math.max(...group.map((candle) => candle.high)),
      low: Math.min(...group.map((candle) => candle.low)),
      open: first.open,
    })
  }
  return merged
}

/** At most `max` bars: neighbours add up, so the total of the range never changes. */
export function thinVolumes(volumes: PricePoint[], max: number): PricePoint[] {
  if (volumes.length <= max || max < 1) return volumes
  const size = Math.ceil(volumes.length / max)
  const merged: PricePoint[] = []
  for (let end = volumes.length; end > 0; end -= size) {
    const group = volumes.slice(Math.max(0, end - size), end)
    const last = group.at(-1)
    if (last) merged.unshift([last[0], group.reduce((sum, [, value]) => sum + value, 0)])
  }
  return merged
}

/** Only the points of the last hour: an hour is the tail of the day's series. */
export function lastHour<T extends PricePoint | Candle>(items: T[]): T[] {
  // A point is a pair; `'at' in` would find the arrays' own `at` method.
  const time = (item: T) => (Array.isArray(item) ? item[0] : (item as Candle).at)
  const end = items.at(-1)
  if (end === undefined) return items
  const from = time(end) - HOUR
  return items.filter((item) => time(item) >= from)
}

/**
 * A day's volume, one bar a day, from the provider's 24-hour volume taken every 24 hours back from
 * the newest point: each value covers its own day, so the bars add up to the volume of the range.
 * Points closer together than a day can only be read this way; daily points are already days.
 */
export function dailyVolumes(rolling: PricePoint[], days: number): PricePoint[] {
  const newest = rolling.at(-1)
  if (!newest || days < 1) return []
  const before = rolling.at(-2)
  if (before && rolling.length > 2 && (rolling[1]?.[0] ?? 0) - (rolling[0]?.[0] ?? 0) >= 20 * HOUR) {
    // Daily points, each the day before it; a newest point taken mid-day would count hours twice.
    const whole = newest[0] - before[0] < 20 * HOUR ? rolling.slice(0, -1) : rolling
    return whole.slice(-days)
  }
  const out: PricePoint[] = []
  let index = rolling.length - 1
  for (let day = 0; day < days; day += 1) {
    const target = newest[0] - day * DAY
    // The newest point at or before the target, within an hour of it.
    while (index > 0 && (rolling[index]?.[0] ?? 0) > target) index -= 1
    const point = rolling[index]
    if (!point || point[0] > target || target - point[0] > HOUR) break
    out.unshift(point)
    if (index === 0) break
  }
  return out
}

/** The sum of the bars: the volume of the whole range. */
export function totalVolume(volumes: PricePoint[]): number | null {
  if (volumes.length === 0) return null
  return volumes.reduce((sum, [, value]) => sum + value, 0)
}

/** The y scale of a box, inset for the stroke; a flat range draws in the middle, not on an edge. */
function scaleY(low: number, high: number, height: number, top: number, bottom: number) {
  return (value: number) =>
    high === low ? height / 2 : top + (1 - (value - low) / (high - low)) * (height - top - bottom)
}

/**
 * A smooth line through the points that never overshoots them (monotone cubic, Fritsch–Carlson):
 * the highest point drawn is the highest point there is.
 */
export function smoothPath(points: { x: number; y: number }[]): string {
  const n = points.length
  if (n === 0) return ''
  const p = (i: number) => points[i] ?? { x: 0, y: 0 }
  const fixed = (value: number) => value.toFixed(1)
  if (n < 3) return `M${points.map((point) => `${fixed(point.x)},${fixed(point.y)}`).join('L')}`
  const slopes: number[] = []
  for (let i = 0; i < n - 1; i += 1) {
    const dx = p(i + 1).x - p(i).x
    slopes.push(dx === 0 ? 0 : (p(i + 1).y - p(i).y) / dx)
  }
  const tangents: number[] = [slopes[0] ?? 0]
  for (let i = 1; i < n - 1; i += 1) {
    const before = slopes[i - 1] ?? 0
    const after = slopes[i] ?? 0
    tangents.push(before * after <= 0 ? 0 : (before + after) / 2)
  }
  tangents.push(slopes[n - 2] ?? 0)
  for (let i = 0; i < n - 1; i += 1) {
    const slope = slopes[i] ?? 0
    if (slope === 0) {
      tangents[i] = 0
      tangents[i + 1] = 0
      continue
    }
    const a = (tangents[i] ?? 0) / slope
    const b = (tangents[i + 1] ?? 0) / slope
    const length = a * a + b * b
    if (length > 9) {
      const t = 3 / Math.sqrt(length)
      tangents[i] = t * a * slope
      tangents[i + 1] = t * b * slope
    }
  }
  let path = `M${fixed(p(0).x)},${fixed(p(0).y)}`
  for (let i = 0; i < n - 1; i += 1) {
    const dx = (p(i + 1).x - p(i).x) / 3
    path +=
      `C${fixed(p(i).x + dx)},${fixed(p(i).y + dx * (tangents[i] ?? 0))}` +
      ` ${fixed(p(i + 1).x - dx)},${fixed(p(i + 1).y - dx * (tangents[i + 1] ?? 0))}` +
      ` ${fixed(p(i + 1).x)},${fixed(p(i + 1).y)}`
  }
  return path
}

/**
 * The line, the area under it, every point's place and the highest and lowest points in a
 * width × height box. `top` and `bottom` leave room for the figures of the highest and lowest point.
 */
export function priceGeometry(
  prices: PricePoint[],
  width: number,
  height: number,
  inset = 3,
  room: { top: number; bottom: number } = { bottom: inset, top: inset },
): PriceGeometry | null {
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
  const y = scaleY(low, high, height, room.top, room.bottom)
  const points = prices.map(([at, price]) => ({ at, price, x: x(at), y: y(price) }))
  const line = smoothPath(points)
  const lastPoint = points.at(-1) ?? points[0]
  const firstPoint = points[0]
  const area =
    firstPoint && lastPoint ? `${line}L${lastPoint.x.toFixed(1)},${height}L${firstPoint.x.toFixed(1)},${height}Z` : line
  let highPoint = points[0] as ChartPoint
  let lowPoint = points[0] as ChartPoint
  for (const point of points) {
    if (point.price > highPoint.price) highPoint = point
    if (point.price < lowPoint.price) lowPoint = point
  }
  return { area, high: highPoint, line, low: lowPoint, points }
}

/**
 * A wick further from all the bodies than twice their whole span (or below a quarter of the lowest
 * body) is a broken print, not a price: it is cut back to its own body, so one bad trade can neither
 * flatten the chart nor name a false high or low.
 */
export function trimWicks(candles: Candle[]): Candle[] {
  const tops = candles.map((candle) => Math.max(candle.open, candle.close))
  const bottoms = candles.map((candle) => Math.min(candle.open, candle.close))
  const bodyHigh = Math.max(...tops)
  const bodyLow = Math.min(...bottoms)
  const span = bodyHigh - bodyLow
  if (!(span > 0)) return candles
  const ceiling = bodyHigh + 2 * span
  const floor = Math.max(bodyLow - 2 * span, bodyLow / 4)
  return candles.map((candle, index) =>
    candle.high <= ceiling && candle.low >= floor
      ? candle
      : {
          ...candle,
          high: candle.high > ceiling ? (tops[index] ?? candle.high) : candle.high,
          low: candle.low < floor ? (bottoms[index] ?? candle.low) : candle.low,
        },
  )
}

/** Candles in a width × height box, with gaps between them and room above and below for figures. */
export function candleGeometry(
  raw: Candle[],
  width: number,
  height: number,
  room: { top: number; bottom: number } = { bottom: 3, top: 3 },
): CandleGeometry | null {
  if (raw.length < 2 || width <= 8 || height <= 8) return null
  const candles = trimWicks(raw)
  const low = Math.min(...candles.map((candle) => candle.low))
  const high = Math.max(...candles.map((candle) => candle.high))
  const y = scaleY(low, high, height, room.top, room.bottom)
  const slot = width / candles.length
  const bodyWidth = Math.max(1.5, Math.min(slot * 0.62, 14))
  let highShape: CandleShape | null = null
  let lowShape: CandleShape | null = null
  const shapes = candles.map((candle, index) => {
    const up = candle.close >= candle.open
    const top = y(Math.max(candle.open, candle.close))
    const bottom = y(Math.min(candle.open, candle.close))
    const shape: CandleShape = {
      at: candle.at,
      bodyBottom: Math.max(bottom, top + 1),
      bodyTop: top,
      candle,
      up,
      wickBottom: y(candle.low),
      wickTop: y(candle.high),
      width: bodyWidth,
      x: slot * index + slot / 2,
    }
    if (!highShape || candle.high > highShape.candle.high) highShape = shape
    if (!lowShape || candle.low < lowShape.candle.low) lowShape = shape
    return shape
  })
  const top = highShape as CandleShape | null
  const bottom = lowShape as CandleShape | null
  if (!top || !bottom) return null
  return {
    candles: shapes,
    high: { at: top.at, price: top.candle.high, x: top.x, y: top.wickTop },
    low: { at: bottom.at, price: bottom.candle.low, x: bottom.x, y: bottom.wickBottom },
  }
}

/** Bars from the bottom of a width × height box; `top` leaves room for the tallest bar's figure. */
export function barGeometry(volumes: PricePoint[], width: number, height: number, top = 0): BarGeometry | null {
  if (volumes.length === 0 || width <= 4 || height <= 4) return null
  const max = Math.max(...volumes.map(([, value]) => value))
  if (!(max > 0)) return null
  const slot = width / volumes.length
  const barWidth = Math.max(1, Math.min(slot * 0.62, 12))
  const bars = volumes.map(([at, value], index) => ({
    at,
    // No trades, no bar; any trade at all keeps at least a hairline.
    top: value > 0 ? height - Math.max(1, (value / max) * (height - top)) : height,
    value,
    width: barWidth,
    x: slot * index + slot / 2,
  }))
  const peak = bars.reduce((best, bar) => (bar.value > best.value ? bar : best), bars[0] as BarShape)
  return { bars, peak }
}

/** The point nearest to a finger at `x`. */
export function nearestPoint<T extends { x: number }>(points: T[], x: number): T | null {
  let best: T | null = null
  for (const point of points) {
    if (best === null || Math.abs(point.x - x) < Math.abs(best.x - x)) best = point
  }
  return best
}

/** The change from the first to the last value of the period, percent; null when it cannot be told. */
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

function clock(date: Date): string {
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`
}

/** The time of a point as the period needs it: "14:05" within a day, "7 груд." or "груд. 2025" beyond. */
export function chartTime(at: number, range: ChartRange, lang: UiLanguage = 'en'): string {
  const date = new Date(at)
  if (range === '1h' || range === '1d') return clock(date)
  const long = range === '1y' || range === 'max'
  if (lang !== 'en' && lang !== 'uk') return long ? monthAndYear(lang, date) : dayAndMonth(lang, date)
  const month = MONTHS[lang][date.getMonth()] ?? ''
  if (long) return `${month} ${date.getFullYear()}`
  return lang === 'uk' ? `${date.getDate()} ${month}` : `${month} ${date.getDate()}`
}

/**
 * The time under a finger: the day and the time up to a month ("9 груд., 15:15"), the day and the
 * year beyond it ("9 груд. 2025"), where a time of day would mean nothing. A bar that stands for a
 * whole day says only the day ("25 лист.").
 */
export function fingerTime(at: number, range: ChartRange, lang: UiLanguage = 'en', wholeDay = false): string {
  const date = new Date(at)
  const long = range === '1y' || range === 'max'
  if (lang !== 'en' && lang !== 'uk') {
    if (long) return fullDate(lang, date)
    return wholeDay ? dayAndMonth(lang, date) : `${dayAndMonth(lang, date)}, ${clock(date)}`
  }
  const month = MONTHS[lang][date.getMonth()] ?? ''
  const day = lang === 'uk' ? `${date.getDate()} ${month}` : `${month} ${date.getDate()}`
  if (long) return `${day}${lang === 'uk' ? '' : ','} ${date.getFullYear()}`
  return wholeDay ? day : `${day}, ${clock(date)}`
}
