// Daily counters of client networks, kept in the registry so that every Edge instance counts the same:
// new @names, wallet checks, searches by @name, reports and feedback (README «Limits»). They live in the table the site's
// reservations count in (`edge.reservation_limits`): a row is a keyed hash of the action, Edge's UTC day
// and one network of the client, so it holds no address, and one day's rows cannot be linked to
// another's. Rows older than a week go with the next count.

import { createHmac } from 'node:crypto'

import { HttpError } from './http.ts'
import { clientNetworks, normalizeAddress, UNPARSED_NETWORK } from './network.ts'
import { rampFactor } from './pow.ts'
import { clientBuckets, dayOf, type ClientBucket, type ReservationStore } from './reservations.ts'

/** What the daily network counters count. */
export type CountedAction = 'name_claim' | 'wallet_check' | 'name_find' | 'name_find_account' | 'report' | 'feedback'

/** The actions counted per client network a UTC day, each with its own limits. */
export type NetworkAction = Exclude<CountedAction, 'name_claim' | 'name_find_account'>

/** Where the counters live: the registry, through the reservation store. */
export type DailyCounters = Pick<ReservationStore, 'admit' | 'release' | 'counted'>

/** A count that went in: what to give back when the action does not happen after all. */
export interface Counted {
  day: string
  hashes: string[]
}

/**
 * How many a UTC day one client may count, on top of each account's own limits: under its own address
 * (an IPv4 address, an IPv6 /64, or the one bucket of every unreadable address) and under each wider
 * network around it (an IPv4 /24, an IPv6 /56 and /48).
 */
export const NETWORK_LIMITS: Record<NetworkAction, { address: number; wide: number }> = {
  // A yes or no about one @name and one address: a payer checks the few requests they open.
  wallet_check: { address: 200, wide: 1000 },
  // A search by exact @name (README «Search by @name»): mobile carriers put many people behind one
  // address, so these sit far above one account's own limit. Edge reads them from the environment.
  name_find: { address: 200, wide: 1000 },
  // Each account sends at most 20 a day (src/reports.ts).
  report: { address: 40, wide: 120 },
  // Each account sends at most 5 a day (src/feedback.ts).
  feedback: { address: 15, wide: 50 },
}

/** Seconds until the next UTC midnight, when the daily counters start again. */
export function secondsToMidnight(now: number): number {
  const day = new Date(now)
  const midnight = Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate() + 1)
  return Math.max(1, Math.ceil((midnight - now) / 1000))
}

/** The address as the counters read it: every unreadable value is one network, never a string the caller varies. */
function readable(ip: string): string {
  return normalizeAddress(ip) === null ? UNPARSED_NETWORK : ip
}

/** The keyed hash of one network's counter of `action` on Edge's UTC day of `now`. */
export function counterHash(secret: Buffer, action: CountedAction, network: string, now: number): string {
  return createHmac('sha256', secret)
    .update(`network-limit-v1.${action}.${dayOf(now)}.${network}`)
    .digest('hex')
}

/** The counters of `action` for a client address, narrowest network first. */
export function networkCounters(
  secret: Buffer,
  action: NetworkAction,
  ip: string,
  now: number,
  limits: { address: number; wide: number } = NETWORK_LIMITS[action],
): ClientBucket[] {
  return clientNetworks(readable(ip)).map(({ bucket, network }, index) => ({
    bucket,
    hash: counterHash(secret, action, network, now),
    limit: index === 0 ? limits.address : limits.wide,
    rampFrom: null,
    rampStep: 1,
  }))
}

/**
 * The counters of a new @name for a client address: the rules of a reservation, scaled from `perDay`.
 * With a proof of work an IPv4 address pays more work past `perDay` and is refused only at 15 times
 * it; an IPv6 /64 is refused past `perDay`; the wider networks only make the work harder. A claim
 * without a proof of work cannot pay more, so it is refused where the work would start to grow.
 */
export function nameClaimCounters(
  secret: Buffer,
  ip: string,
  now: number,
  perDay: number,
  paid: boolean,
): ClientBucket[] {
  const limits = { address: perDay, v4Cap: perDay * 15, v4Net24: perDay * 5, v6Net56: perDay * 2, v6Net48: perDay * 10 }
  const counters = clientBuckets(secret, readable(ip), now, limits, (network) =>
    counterHash(secret, 'name_claim', network, now),
  )
  return paid
    ? counters
    : counters.map((counter) => ({ ...counter, limit: Math.min(counter.limit, counter.rampFrom ?? counter.limit) }))
}

/** How many times the usual work the next count costs: the most any of the counters asks. */
export async function workOf(store: DailyCounters, counters: readonly ClientBucket[], now: number): Promise<number> {
  const day = dayOf(now)
  const counts = await Promise.all(counters.map((counter) => store.counted(counter.hash, day)))
  return Math.max(
    1,
    ...counters.map((counter, index) => rampFactor(counts[index] ?? 0, counter.rampFrom, counter.rampStep)),
  )
}

/**
 * Counts one action in every counter, or in none. Past a limit: `429 <code>` with the seconds to Edge's
 * midnight, and nothing counted.
 */
export async function admitCount(
  store: DailyCounters,
  counters: readonly ClientBucket[],
  now: number,
  refusal: { code: string; message: string },
): Promise<Counted> {
  const day = dayOf(now)
  if ((await store.admit(counters, day)) !== null) {
    throw new HttpError(429, refusal.code, refusal.message, {
      headers: { 'retry-after': String(secondsToMidnight(now)) },
    })
  }
  return { day, hashes: counters.map((counter) => counter.hash) }
}

/** Gives a count back, for an action that was counted and did not happen; a failure only logs. */
export async function giveBack(store: DailyCounters, count: Counted, log: (line: string) => void): Promise<void> {
  await store.release(count.hashes, count.day).catch(() => log('network count give_back failed'))
}
