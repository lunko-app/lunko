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

/** A holder without a real name: the screen words the kind in the reader's language. */
export type HolderKind = 'wallet' | 'pool' | 'burn'

/** What a holder is called: a kind, or the exchange's or protocol's own name as the provider gives it. */
export type HolderLabel = { kind: HolderKind } | { name: string }

export interface TopHolder {
  rank: number
  label: HolderLabel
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

/** Words of a pool's own accounts: "LP", "Pool Authority", "Raydium Authority V4", "Vault". */
const POOL_WORDS = /\b(lp|pool|amm|liquidity|authority|vault|bonding curve)\b/i
const BURN_WORDS = /\b(burn|burned|burnt|dead|incinerator)\b/i
/** English words that name no one: a label made only of them, and digits, is a plain wallet. */
const GENERIC_WORDS = new Set(
  'wallet team treasury dev developer deployer creator owner marketing reserve holder account main hot cold deposit user multisig staking stake rewards airdrop fee fees program contract unknown whale fund'.split(
    ' ',
  ),
)

/**
 * A holder's label for the screen (P-17). Known kinds are worded by the screen in the reader's
 * language; a real exchange or protocol name stays as the provider gives it, without a trailing
 * "Hot Wallet 2"; no raw English word and no address ever reaches the screen (B-09).
 */
export function holderLabel(label: unknown): HolderLabel {
  const text = textOf(label)?.trim() ?? null
  if (text === null || ADDRESS_LIKE.test(text)) return { kind: 'wallet' }
  if (POOL_WORDS.test(text)) return { kind: 'pool' }
  if (BURN_WORDS.test(text)) return { kind: 'burn' }
  const words = text.split(/[\s_-]+/).filter((word) => word.length > 0)
  const named = words.filter((word) => !/^\d+$/.test(word) && !GENERIC_WORDS.has(word.toLowerCase()))
  if (named.length === 0 || !/[A-Za-z]{2}/.test(named.join(''))) return { kind: 'wallet' }
  // "Binance Hot Wallet 2" names Binance: the generic tail goes.
  const name = words.slice(0, words.lastIndexOf(named.at(-1) ?? '') + 1).join(' ')
  return { name: name.length > 32 ? name.slice(0, 31) + '…' : name }
}

export function toTopHolders(answer: EdgeAnswer): TopHolder[] {
  // A token without holder data comes back as `{ data: [] }`.
  const holders = arrayOf(objectOf(objectOf(objectOf(answer.data).data).attributes).holders).map(objectOf)
  return holders
    .flatMap((holder): TopHolder[] => {
      const rank = numberOf(holder.rank)
      return rank === null
        ? []
        : [{ label: holderLabel(holder.label), rank, sharePercent: numberOf(holder.percentage) }]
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
