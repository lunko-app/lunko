import { keepPreviousData, useQuery } from '@tanstack/react-query'

import {
  arrayOf,
  getEdge,
  numberOf,
  objectOf,
  textOf,
  type EdgeAnswer,
} from '@/features/market/data-access/market-edge'
import type { TokenPool } from '@/features/market/data-access/token-card'

// "Details" of a Living Card (P-17): the largest holders, the number of holders over time and the
// locked share of the largest pools, read through Lunko Edge. Holder data at the provider is in
// beta: an empty answer means "No data", never zero. Holder addresses are dropped right here, so
// no screen can show one or match it to a LUNKO @name.

export interface TopHolder {
  rank: number
  /** The exchange or protocol name the provider gives, otherwise a plain word such as "Wallet". */
  name: string
  /** Share of the total supply, %. */
  sharePercent: number | null
}

export type HoldersRange = '7' | '30' | 'max'

export interface HoldersPoint {
  /** Milliseconds since the epoch. */
  at: number
  count: number
}

export interface PoolLock {
  /** Locked share of the pool's liquidity, %; the provider updates it once a day. */
  lockedPercent: number | null
  /** The exchange's name as the provider writes it, such as "Orca". */
  dexName: string | null
}

/** Solana gives at most 40 top holders. */
const MAX_HOLDERS = 40
/** Edge takes at most 30 pools per request. */
const MAX_POOLS = 30
const ADDRESS_LIKE = /[1-9A-HJ-NP-Za-km-z]{32,44}/

/** A holder's name for the screen: a real name from the provider, otherwise a plain word. */
export function holderName(label: unknown): string {
  const text = textOf(label)
  if (text === null || ADDRESS_LIKE.test(text)) return 'Wallet'
  if (/^lp$/i.test(text)) return 'Liquidity pool'
  // Placeholders such as "Wallet 3" or "1" name no exchange or protocol.
  if (/^(wallet)?\s*\d*$/i.test(text) || !/[A-Za-z]{2}/.test(text)) return 'Wallet'
  return text.length > 32 ? `${text.slice(0, 31)}…` : text
}

export function toTopHolders(answer: EdgeAnswer): TopHolder[] {
  // A token without holder data comes back as `{ data: [] }`.
  const holders = arrayOf(objectOf(objectOf(objectOf(answer.data).data).attributes).holders).map(objectOf)
  return holders
    .flatMap((holder): TopHolder[] => {
      const rank = numberOf(holder.rank)
      return rank === null ? [] : [{ name: holderName(holder.label), rank, sharePercent: numberOf(holder.percentage) }]
    })
    .sort((a, b) => a.rank - b.rank)
    .slice(0, MAX_HOLDERS)
}

export function toHoldersPoints(answer: EdgeAnswer): HoldersPoint[] {
  const list = arrayOf(objectOf(objectOf(objectOf(answer.data).data).attributes).token_holders_list)
  return list
    .flatMap((item): HoldersPoint[] => {
      const [time, value] = arrayOf(item)
      const at = typeof time === 'string' ? Date.parse(time) : Number.NaN
      const count = numberOf(value)
      return Number.isFinite(at) && count !== null ? [{ at, count }] : []
    })
    .sort((a, b) => a.at - b.at)
}

/** Lock data and exchange names by pool address. */
export function toPoolLocks(answer: EdgeAnswer): Record<string, PoolLock> {
  const body = objectOf(answer.data)
  const dexNames = new Map<string, string>()
  for (const item of arrayOf(body.included).map(objectOf)) {
    const id = textOf(item.id)
    const name = textOf(objectOf(item.attributes).name)
    if (item.type === 'dex' && id !== null && name !== null) dexNames.set(id, name)
  }
  const locks: Record<string, PoolLock> = {}
  for (const pool of arrayOf(body.data).map(objectOf)) {
    const attributes = objectOf(pool.attributes)
    const address = textOf(attributes.address)
    if (address === null) continue
    const dexId = textOf(objectOf(objectOf(objectOf(pool.relationships).dex).data).id)
    locks[address] = {
      dexName: dexId === null ? null : (dexNames.get(dexId) ?? null),
      lockedPercent: numberOf(attributes.locked_liquidity_percentage),
    }
  }
  return locks
}

export interface LockedShare {
  /** Locked share of the liquidity of the pools that have lock data, weighted by liquidity, %. */
  percent: number | null
  /** Pools with lock data, out of all the pools on the card. */
  known: number
  total: number
}

export function lockedShare(pools: TokenPool[], locks: Record<string, PoolLock> | undefined): LockedShare {
  const measured = pools.flatMap((pool) => {
    const locked = pool.address === null ? null : (locks?.[pool.address]?.lockedPercent ?? null)
    return locked === null || pool.liquidityUsd === null ? [] : [{ liquidity: pool.liquidityUsd, locked }]
  })
  const liquidity = measured.reduce((sum, pool) => sum + pool.liquidity, 0)
  const percent =
    measured.length === 0
      ? null
      : liquidity > 0
        ? measured.reduce((sum, pool) => sum + pool.locked * pool.liquidity, 0) / liquidity
        : measured.reduce((sum, pool) => sum + pool.locked, 0) / measured.length
  return { known: measured.length, percent, total: pools.length }
}

/** Addresses of the card's pools for one lock-data request, in a stable order. */
export function poolAddresses(pools: TokenPool[]): string[] {
  return [...new Set(pools.flatMap((pool) => (pool.address === null ? [] : [pool.address])))].sort().slice(0, MAX_POOLS)
}

// Edge keeps holder and lock data for an hour; a failed beta answer is retried once, then "No data".
const DETAIL_QUERY = { retry: 1, staleTime: 5 * 60_000 } as const

export function useTopHolders(mint: string) {
  return useQuery({
    ...DETAIL_QUERY,
    queryFn: async () => {
      const answer = await getEdge(`/market/token/solana/${mint}/holders`)
      return { asOf: answer.asOf, holders: toTopHolders(answer) }
    },
    queryKey: ['token-holders', mint],
  })
}

export function useHoldersChart(mint: string, range: HoldersRange) {
  return useQuery({
    ...DETAIL_QUERY,
    // While another range loads, the last chart stays (dimmed) instead of jumping to empty.
    placeholderData: keepPreviousData,
    queryFn: async () => {
      const answer = await getEdge(`/market/token/solana/${mint}/holders-chart?days=${range}`)
      return { asOf: answer.asOf, points: toHoldersPoints(answer), range }
    },
    queryKey: ['token-holders-chart', mint, range],
  })
}

export function usePoolLocks(pools: TokenPool[]) {
  const addresses = poolAddresses(pools)
  return useQuery({
    ...DETAIL_QUERY,
    enabled: addresses.length > 0,
    queryFn: async () => {
      const answer = await getEdge(`/market/pools/solana/multi?addresses=${addresses.join(',')}`)
      return { asOf: answer.asOf, pools: toPoolLocks(answer) }
    },
    queryKey: ['pool-locks', addresses.join(',')],
  })
}
