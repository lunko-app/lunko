// Where a request comes from, for the one rule that depends on it: tokenized stocks are neither bought
// nor sold from the places listed below. Prices, charts, the stock list, a quote without a wallet and the
// status of an order already made stay open everywhere, and so do swaps of ordinary tokens while the stock
// list can be read. While it cannot (a new instance with the provider down, no copy to go by), an order
// with a wallet from a listed or unknown place waits (503), an ordinary token's too: a stock cannot be told
// from a token then.
//
// Vercel's network puts the country (and the first-level region) of the client's public address in
// request headers. Edge reads them only on Vercel, where the network sets them; anywhere else a client
// could write them itself, so they count as unknown there. An unknown country never trades stocks.

import type { IncomingMessage } from 'node:http'

import type { EdgeConfig } from './config.ts'
import { HttpError } from './http.ts'

/**
 * Countries (ISO 3166-1 alpha-2) where tokenized stocks are not bought or sold through Edge: the
 * United States with its territories (American Samoa, Guam, the Northern Mariana Islands, Puerto Rico,
 * the outlying islands, the US Virgin Islands), the United Kingdom, Cuba, Iran, North Korea, Syria,
 * Russia and Belarus. The swap provider asks for the United States; the rest of the list is LUNKO's own.
 */
export const STOCK_TRADING_OFF_COUNTRIES: ReadonlySet<string> = new Set([
  'US',
  'AS',
  'GU',
  'MP',
  'PR',
  'UM',
  'VI',
  'GB',
  'CU',
  'IR',
  'KP',
  'SY',
  'RU',
  'BY',
])

/**
 * First-level regions where the same holds, by country and the region part of their ISO 3166-2 code, as
 * Vercel's network names them. An address tells a region, not a town, so LUNKO closes a whole region where
 * most of its people live under occupation: in Ukraine, Luhansk (09), Donetsk (14), Sevastopol (40) and
 * Crimea (43). A region whose main city is free stays open. This is LUNKO's own rule, not a list of every
 * occupied place.
 */
export const STOCK_TRADING_OFF_REGIONS: ReadonlyMap<string, ReadonlySet<string>> = new Map([
  ['UA', new Set(['09', '14', '40', '43'])],
])

/** Codes that stand for "no country": the user-assigned XX and ZZ. */
const NO_COUNTRY: ReadonlySet<string> = new Set(['XX', 'ZZ'])

export const COUNTRY_HEADER = 'x-vercel-ip-country'
export const REGION_HEADER = 'x-vercel-ip-country-region'

/** The client's country and region as Edge may trust them; null where it cannot tell. */
export interface RequestPlace {
  country: string | null
  /** The region part of its ISO 3166-2 code, such as `43` for Crimea; null without a country or a readable region. */
  region: string | null
  /** Set when the network sent a region Edge cannot read, such as two values joined: `43, 30`. */
  regionUnreadable?: true
}

function header(req: IncomingMessage, name: string): string | null {
  const value = req.headers[name]
  const first = Array.isArray(value) ? value[0] : value
  const trimmed = first?.trim().toUpperCase()
  return trimmed ? trimmed : null
}

/** Where `req` comes from: from Vercel's headers on Vercel, from `DEV_COUNTRY` elsewhere (or unknown). */
export function placeOf(req: IncomingMessage, geo: EdgeConfig['geo']): RequestPlace {
  if (!geo.trustHeader) return { country: geo.devCountry, region: null }
  const raw = header(req, COUNTRY_HEADER)
  const country = raw !== null && /^[A-Z]{2}$/.test(raw) && !NO_COUNTRY.has(raw) ? raw : null
  const region = header(req, REGION_HEADER)
  if (country === null || region === null) return { country, region: null }
  if (/^[A-Z0-9]{1,3}$/.test(region)) return { country, region }
  return { country, region: null, regionUnreadable: true }
}

/**
 * Whether tokenized stocks may be bought or sold from `place`: `off` in a listed country or region,
 * `unknown` without a country. A country with listed regions and a region sent but unreadable is
 * `unknown` too; without a region header at all it counts by the country alone.
 */
export function stockTradingAt(place: RequestPlace): 'allowed' | 'off' | 'unknown' {
  if (place.country === null) return 'unknown'
  if (STOCK_TRADING_OFF_COUNTRIES.has(place.country)) return 'off'
  const closed = STOCK_TRADING_OFF_REGIONS.get(place.country)
  if (closed === undefined) return 'allowed'
  if (place.regionUnreadable) return 'unknown'
  if (place.region !== null && closed.has(place.region)) return 'off'
  return 'allowed'
}

/** The error code of a stock order refused for where it comes from. Stable: the app reads it. */
export const STOCKS_UNAVAILABLE_HERE = 'stocks_unavailable_here'

/**
 * The refusal of a stock buy or sell from `where`. `reason: no_route` lets apps that do not know the
 * code yet show the sentence they already have for a pair without a route.
 */
export function stockTradingRefused(where: 'off' | 'unknown'): HttpError {
  return new HttpError(
    422,
    STOCKS_UNAVAILABLE_HERE,
    where === 'off'
      ? 'tokenized stocks cannot be bought or sold from this place'
      : 'where this request comes from is not known, so tokenized stocks cannot be bought or sold',
    { details: { reason: 'no_route', place: where === 'off' ? 'listed' : 'unknown' } },
  )
}
