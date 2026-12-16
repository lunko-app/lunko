import { currencyOfMint } from '@/features/pay/util/pay-assets'
import type { PayCluster } from '@/features/pay/util/pay-request'
import type { UiLanguage } from '@/i18n/language'
import { decimalMark, groupMark } from '@/i18n/format'

// What one operation did to this wallet, read from the balances the network recorded before and
// after it: sent, received or swapped, and how much. Balances, not instructions, so a swap through
// any program and a payment through any wallet read the same way. Nothing here is guessed: an
// operation that moved nothing of this wallet's (a sign-in record, a failed attempt) stays an
// "operation" without an amount.

const WRAPPED_SOL = 'So11111111111111111111111111111111111111112'
// Opening a token account for someone costs about 0.002 SOL of rent. Next to a token movement that
// is a cost, not what the person sent.
const RENT_DUST = 3_000_000n

export interface AssetChange {
  /** Null for SOL. */
  mint: string | null
  decimals: number
  /** Base units; negative when the wallet gave it away. */
  change: bigint
}

export type OperationKind = 'sent' | 'received' | 'swap' | 'other'

export interface OperationSummary {
  kind: OperationKind
  /** What left the wallet (sent, swap). */
  out: AssetChange | null
  /** What came in (received, swap). */
  in: AssetChange | null
}

interface RawTokenBalance {
  accountIndex?: unknown
  mint?: unknown
  owner?: unknown
  uiTokenAmount?: { amount?: unknown; decimals?: unknown }
}

/** The parts of a `getTransaction` answer (jsonParsed) this reads. */
export interface RawTransaction {
  meta?: {
    err?: unknown
    fee?: unknown
    postBalances?: readonly unknown[]
    postTokenBalances?: readonly RawTokenBalance[] | null
    preBalances?: readonly unknown[]
    preTokenBalances?: readonly RawTokenBalance[] | null
  } | null
  transaction: { message: { accountKeys: readonly unknown[] } }
}

const OTHER: OperationSummary = { in: null, kind: 'other', out: null }

function big(value: unknown): bigint | null {
  if (typeof value === 'bigint') return value
  if (typeof value === 'number' && Number.isInteger(value)) return BigInt(value)
  if (typeof value === 'string' && /^\d+$/.test(value)) return BigInt(value)
  return null
}

function keyOf(key: unknown): string {
  if (typeof key === 'string') return key
  if (key && typeof key === 'object' && 'pubkey' in key) return String((key as { pubkey: unknown }).pubkey)
  return ''
}

function largest(changes: AssetChange[]): AssetChange | null {
  // A token first: next to it SOL is usually the fee or rent. Then the largest amount.
  const tokens = changes.filter((item) => item.mint !== null)
  const pool = tokens.length > 0 ? tokens : changes
  return pool.reduce<AssetChange | null>((best, item) => {
    const size = item.change < 0n ? -item.change : item.change
    const bestSize = best ? (best.change < 0n ? -best.change : best.change) : -1n
    return size > bestSize ? item : best
  }, null)
}

export function summarizeOperation(transaction: RawTransaction | null, owner: string): OperationSummary {
  const meta = transaction?.meta
  if (!transaction || !meta || meta.err) return OTHER
  const keys = transaction.transaction.message.accountKeys.map(keyOf)
  const index = keys.indexOf(owner)

  let sol = 0n
  if (index >= 0) {
    const pre = big(meta.preBalances?.[index])
    const post = big(meta.postBalances?.[index])
    if (pre !== null && post !== null) {
      sol = post - pre
      // The fee is the network's, shown on the review screen; here the person sees what they moved.
      const fee = big(meta.fee)
      if (index === 0 && fee !== null) sol += fee
    }
  }

  const tokens = new Map<string, { decimals: number; change: bigint }>()
  const add = (balances: readonly RawTokenBalance[] | null | undefined, sign: 1n | -1n) => {
    for (const balance of balances ?? []) {
      if (balance.owner !== owner || typeof balance.mint !== 'string') continue
      const amount = big(balance.uiTokenAmount?.amount)
      const decimals = balance.uiTokenAmount?.decimals
      if (amount === null || typeof decimals !== 'number') continue
      const entry = tokens.get(balance.mint) ?? { change: 0n, decimals }
      entry.change += sign * amount
      tokens.set(balance.mint, entry)
    }
  }
  add(meta.preTokenBalances, -1n)
  add(meta.postTokenBalances, 1n)

  const changes: AssetChange[] = []
  for (const [mint, entry] of tokens) {
    if (entry.change === 0n) continue
    if (mint === WRAPPED_SOL) sol += entry.change
    else changes.push({ change: entry.change, decimals: entry.decimals, mint })
  }
  const solSize = sol < 0n ? -sol : sol
  if (sol !== 0n && !(changes.length > 0 && solSize < RENT_DUST)) changes.push({ change: sol, decimals: 9, mint: null })

  const outs = changes.filter((item) => item.change < 0n)
  const ins = changes.filter((item) => item.change > 0n)
  if (outs.length > 0 && ins.length > 0) return { in: largest(ins), kind: 'swap', out: largest(outs) }
  if (outs.length > 0) return { in: null, kind: 'sent', out: largest(outs) }
  if (ins.length > 0) return { in: largest(ins), kind: 'received', out: null }
  return OTHER
}

const THIN = ' '
const SHOWN_DECIMALS = 6

/** The amount alone, the way the reader reads numbers ("0,001"): cut, never rounded up. */
export function formatAssetAmount(item: AssetChange, lang: UiLanguage): string {
  const units = item.change < 0n ? -item.change : item.change
  const scale = 10n ** BigInt(item.decimals)
  const whole = units / scale
  const fraction = (units % scale).toString().padStart(item.decimals, '0').slice(0, SHOWN_DECIMALS).replace(/0+$/, '')
  const point = decimalMark(lang)
  if (whole === 0n && fraction === '') return `< 0${point}${'0'.repeat(SHOWN_DECIMALS - 1)}1`
  const grouped = whole.toString().replace(/\B(?=(\d{3})+(?!\d))/g, groupMark(lang, THIN))
  return `${grouped}${fraction ? `${point}${fraction}` : ''}`
}

/** "0,001 SOL", "12,5 USDC"; null for a token LUNKO does not know: it is never named by its ticker. */
export function formatAssetChange(item: AssetChange, cluster: PayCluster, lang: UiLanguage): string | null {
  const symbol = currencyOfMint(cluster, item.mint)
  return symbol ? `${formatAssetAmount(item, lang)} ${symbol}` : null
}

/**
 * One side of an operation as Activity shows it: a payment currency (`known`), a token named the way
 * "My money" names it ("0,05 NVDAx"), or the amount with "another token". `symbol` is undefined while
 * Lunko Edge is asked: the amount stands alone until then.
 */
export function activityAssetText(
  item: AssetChange,
  known: string | null,
  symbol: string | null | undefined,
  lang: UiLanguage,
  otherToken: string,
): string {
  if (known !== null) return known
  const amount = formatAssetAmount(item, lang)
  if (symbol === undefined) return amount
  return symbol === null ? `${amount} (${otherToken})` : `${amount} ${symbol}`
}
