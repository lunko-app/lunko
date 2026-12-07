import type { HoldersPoint } from '@/features/market/data-access/token-details'

// The small holder-count chart of a Living Card: pure geometry, drawn by the UI with SVG.

/** At most `max` points, evenly spaced, always keeping the first and the last. */
export function thinPoints(points: HoldersPoint[], max: number): HoldersPoint[] {
  if (points.length <= max || max < 2) return points
  const step = (points.length - 1) / (max - 1)
  return Array.from({ length: max }, (_, index) => points[Math.round(index * step)]).filter(
    (point): point is HoldersPoint => point !== undefined,
  )
}

export interface ChartPaths {
  line: string
  area: string
}

/** SVG paths for the line and the area under it in a width × height box, inset for the stroke. */
export function chartPaths(points: HoldersPoint[], width: number, height: number, inset = 2): ChartPaths | null {
  const first = points[0]
  const last = points.at(-1)
  if (points.length < 2 || first === undefined || last === undefined || width <= 2 * inset || height <= 2 * inset) {
    return null
  }
  const counts = points.map((point) => point.count)
  const low = Math.min(...counts)
  const high = Math.max(...counts)
  const span = last.at - first.at
  const x = (at: number) => inset + (span > 0 ? (at - first.at) / span : 0) * (width - 2 * inset)
  // A flat count draws a flat line in the middle rather than on an edge.
  const y = (count: number) =>
    high === low ? height / 2 : inset + (1 - (count - low) / (high - low)) * (height - 2 * inset)
  const line = `M${points.map((point) => `${x(point.at).toFixed(1)},${y(point.count).toFixed(1)}`).join('L')}`
  const area = `${line}L${x(last.at).toFixed(1)},${height}L${x(first.at).toFixed(1)},${height}Z`
  return { area, line }
}

export interface HoldersChange {
  from: number
  to: number
  delta: number
  /** Time of the first point, ms since the epoch. */
  since: number
}

export function holdersChange(points: HoldersPoint[]): HoldersChange | null {
  const first = points[0]
  const last = points.at(-1)
  if (points.length < 2 || first === undefined || last === undefined) return null
  return { delta: last.count - first.count, from: first.count, since: first.at, to: last.count }
}
