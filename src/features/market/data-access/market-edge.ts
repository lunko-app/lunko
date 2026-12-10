import { MARKET_EDGE_URL } from '@/core/config'

// Market data is read only through Lunko Edge: the provider key lives there, never in the app.
// These helpers read the provider's answers defensively: missing data stays null, never zero.

export interface Attribution {
  text: string
  url: string
}

/** An Edge market answer: the provider's data, when Edge fetched it (ISO 8601) and the attribution lines. */
export interface EdgeAnswer {
  data: unknown
  asOf: string
  attribution: Attribution[]
}

export type Json = Record<string, unknown>

export const objectOf = (value: unknown): Json =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as Json) : {}

export const arrayOf = (value: unknown): unknown[] => (Array.isArray(value) ? value : [])

/** A number from the provider's strings or numbers; missing data stays null, never zero. */
export function numberOf(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null
  const parsed = typeof value === 'number' ? value : Number(value)
  return Number.isFinite(parsed) ? parsed : null
}

/** A non-empty trimmed string, or null. */
export function textOf(value: unknown): string | null {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : null
}

/** The older of two "as of" times, so a card never claims fresher data than it shows. */
export function olderAsOf(a: string, b: string): string {
  return Date.parse(a) <= Date.parse(b) ? a : b
}

/** Edge said it has no data for this asset (`404 no_data`): the screen says "No data", never zero. */
export class NoMarketData extends Error {
  constructor(path: string) {
    super(`No market data for ${path}`)
    this.name = 'NoMarketData'
  }
}

/** The version Edge's health check names, or null when it names none. */
export async function getEdgeVersion(signal?: AbortSignal): Promise<string | null> {
  const response = await fetch(`${MARKET_EDGE_URL}/health`, { headers: { accept: 'application/json' }, signal })
  return textOf(objectOf(await response.json().catch(() => null)).version)
}

export async function getEdge(path: string, signal?: AbortSignal): Promise<EdgeAnswer> {
  const response = await fetch(`${MARKET_EDGE_URL}${path}`, { headers: { accept: 'application/json' }, signal })
  if (response.status === 404) {
    const body = (await response.json().catch(() => null)) as { error?: string } | null
    if (body?.error === 'no_data') throw new NoMarketData(path)
  }
  if (!response.ok) throw new Error(`Lunko Edge answered ${response.status} for market data`)
  return (await response.json()) as EdgeAnswer
}
