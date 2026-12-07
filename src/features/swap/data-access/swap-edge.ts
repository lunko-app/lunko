import { MARKET_EDGE_URL } from '@/core/config'
import { arrayOf, numberOf, objectOf, textOf } from '@/features/market/data-access/market-edge'

// Swaps through Lunko Edge (contract: server/edge/README.md, "Swap"). Edge adds the key and returns
// the transaction for the person's wallet to sign; it never signs and never holds funds. A swap is
// an ordinary public Solana transaction: nothing here calls it private (CLAIMS §8).

export type SwapExecution = 'sync' | 'async'
export type SwapSubmit = 'edge' | 'rpc'

export interface SwapOrder {
  inputMint: string
  outputMint: string
  inAmount: bigint
  outAmount: bigint
  /** The least the swap gives after slippage. */
  minOutAmount: bigint
  slippageBps: number | null
  priceImpactPct: number | null
  venues: string[]
  /** Base64 transaction to sign; null for a price-only answer (no wallet given). */
  transaction: string | null
  lastValidBlockHeight: number | null
  contextSlot: number | null
  priorityFeeLamports: bigint | null
  execution: SwapExecution
  submit: SwapSubmit
  stock: { ticker: string; provider: string } | null
  /** A token with a scaled amount pays out its quote divided by this; null when it has none. */
  uiMultiplier: number | null
  asOf: string
}

export type SwapProblemCode = 'no_route' | 'rejected' | 'expired' | 'invalid' | 'unavailable'

/** A swap that cannot go on, with a short code for the screen's plain sentence (B-09). */
export class SwapProblem extends Error {
  readonly code: SwapProblemCode
  readonly reason: string | null
  constructor(code: SwapProblemCode, reason: string | null = null) {
    super(`swap ${code}${reason ? `: ${reason}` : ''}`)
    this.name = 'SwapProblem'
    this.code = code
    this.reason = reason
  }
}

function units(value: unknown): bigint | null {
  if (typeof value === 'string' && /^\d+$/.test(value)) return BigInt(value)
  if (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0) return BigInt(value)
  return null
}

export function parseSwapOrder(body: unknown): SwapOrder | null {
  const answer = objectOf(body)
  const data = objectOf(answer.data)
  const inputMint = textOf(data.inputMint)
  const outputMint = textOf(data.outputMint)
  const inAmount = units(data.inAmount)
  const outAmount = units(data.outAmount)
  if (!inputMint || !outputMint || inAmount === null || outAmount === null) return null
  const stock = objectOf(answer.stock)
  const ticker = textOf(stock.ticker)
  const impact = Number(data.priceImpactPct)
  const multiplier = Number(data.scaledUiMultiplier)
  return {
    asOf: textOf(answer.asOf) ?? new Date().toISOString(),
    contextSlot: numberOf(data.contextSlot),
    execution: answer.execution === 'async' ? 'async' : 'sync',
    inAmount,
    inputMint,
    lastValidBlockHeight: numberOf(data.lastValidBlockHeight),
    minOutAmount: units(data.minOutAmount) ?? units(data.otherAmountThreshold) ?? outAmount,
    outAmount,
    outputMint,
    priceImpactPct: Number.isFinite(impact) ? impact : null,
    priorityFeeLamports: units(data.prioritizationFeeLamports),
    slippageBps: numberOf(data.slippageBps),
    stock: ticker ? { provider: textOf(stock.provider) ?? '', ticker } : null,
    submit: answer.submit === 'edge' ? 'edge' : 'rpc',
    transaction: textOf(data.transaction),
    uiMultiplier:
      data.scaledUiMultiplier !== undefined && Number.isFinite(multiplier) && multiplier > 0 ? multiplier : null,
    venues: arrayOf(data.routePlan)
      .map((step) => textOf(objectOf(step).venue))
      .filter((venue): venue is string => venue !== null),
  }
}

async function readJson(response: Response): Promise<Record<string, unknown>> {
  try {
    return objectOf(await response.json())
  } catch {
    return {}
  }
}

/** The problem a refused answer means for the person. */
export function problemFrom(status: number, body: Record<string, unknown>): SwapProblem {
  const reason = textOf(body.reason) ?? textOf(body.error)
  if (status === 422 && (reason === 'route_not_found' || reason === 'no_route'))
    return new SwapProblem('no_route', reason)
  if (status === 422 && reason === 'blockhash_expired') return new SwapProblem('expired', reason)
  if (status === 422) return new SwapProblem('rejected', reason)
  if (status === 400) return new SwapProblem('invalid', reason)
  return new SwapProblem('unavailable', reason ?? String(status))
}

export interface OrderQuery {
  inputMint: string
  outputMint: string
  amount: bigint
  /** With the wallet the answer carries the transaction to sign; without it, the price only. */
  userPublicKey?: string
}

export async function fetchSwapOrder(query: OrderQuery, signal?: AbortSignal): Promise<SwapOrder> {
  const params = new URLSearchParams({
    amount: query.amount.toString(),
    inputMint: query.inputMint,
    outputMint: query.outputMint,
  })
  if (query.userPublicKey) params.set('userPublicKey', query.userPublicKey)
  const response = await fetch(`${MARKET_EDGE_URL}/swap/order?${params.toString()}`, { signal })
  const body = await readJson(response)
  if (!response.ok) throw problemFrom(response.status, body)
  const order = parseSwapOrder(body)
  if (!order) throw new SwapProblem('unavailable', 'unreadable_order')
  return order
}

/** Sends a stock order the wallet signed; `null` means the provider did not say yet (contract: 202). */
export async function submitSwap(transaction: string): Promise<string | null> {
  const response = await fetch(`${MARKET_EDGE_URL}/swap/submit`, {
    body: JSON.stringify({ transaction }),
    headers: { 'content-type': 'application/json' },
    method: 'POST',
  })
  const body = await readJson(response)
  if (response.status === 202) return null
  if (!response.ok) throw problemFrom(response.status, body)
  return textOf(body.signature)
}

export type OrderState = 'pending' | 'expired' | 'failed' | 'open' | 'pendingClose' | 'closed' | 'unknown'

/** The state of an asynchronous stock order; `expired`, `failed` and `closed` are final. */
export async function fetchOrderState(signature: string, lastValidBlockHeight: number | null): Promise<OrderState> {
  const params = new URLSearchParams({ signature })
  if (lastValidBlockHeight !== null) params.set('lastValidBlockHeight', String(lastValidBlockHeight))
  const response = await fetch(`${MARKET_EDGE_URL}/swap/order-status?${params.toString()}`)
  if (!response.ok) return 'unknown'
  const status = textOf(objectOf((await readJson(response)).data).status)
  const known: readonly OrderState[] = ['pending', 'expired', 'failed', 'open', 'pendingClose', 'closed']
  return known.find((state) => state === status) ?? 'unknown'
}
