import { MARKET_EDGE_URL } from '@/core/config'
import { arrayOf, numberOf, objectOf, textOf } from '@/features/market/data-access/market-edge'

// Swaps through Lunko Edge (contract: server/edge/README.md, "Swap"). Edge adds the key and returns
// the transaction for the person's wallet to sign; it never signs and never holds funds. A swap is
// an ordinary public Solana transaction: nothing here calls it private.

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

export type SwapProblemCode = 'no_route' | 'rejected' | 'expired' | 'invalid' | 'unavailable' | 'unavailable_here'

/** A swap that cannot go on, with a short code for the screen's plain sentence. */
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

/** A slot or a block height: a whole number, or unknown. The screen counts blocks with it in BigInt. */
function wholeOf(value: unknown): number | null {
  const parsed = numberOf(value)
  return parsed !== null && Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : null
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
    contextSlot: wholeOf(data.contextSlot),
    execution: answer.execution === 'async' ? 'async' : 'sync',
    inAmount,
    inputMint,
    lastValidBlockHeight: wholeOf(data.lastValidBlockHeight),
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
  // Stocks are not sold where the person is: its own sentence, before the reason no_route it also carries.
  if (status === 422 && textOf(body.error) === 'stocks_unavailable_here')
    return new SwapProblem('unavailable_here', 'stocks_unavailable_here')
  if (status === 422 && (reason === 'route_not_found' || reason === 'no_route'))
    return new SwapProblem('no_route', reason)
  if (status === 422 && reason === 'blockhash_expired') return new SwapProblem('expired', reason)
  if (status === 422) return new SwapProblem('rejected', reason)
  if (status === 400) return new SwapProblem('invalid', reason)
  return new SwapProblem('unavailable', reason ?? String(status))
}

/** A swap request to Edge gives up after this long, its answer read in full. */
export const EDGE_TIME_LIMIT = 15_000

interface EdgeAnswer {
  ok: boolean
  status: number
  body: Record<string, unknown>
}

/**
 * Every swap request is a POST with a JSON body: a wallet address or a signature never goes into a
 * path or a query, which hosting logs keep next to the client's address. The phone's HTTP client
 * waits for ever on its own, so a request with no answer in EDGE_TIME_LIMIT is "unavailable": a
 * screen that waits on Edge never waits for good. A cancel by the caller stays a cancel.
 */
async function postSwap(path: string, body: Record<string, unknown>, signal?: AbortSignal): Promise<EdgeAnswer> {
  const controller = new AbortController()
  let late = false
  const timer = setTimeout(() => {
    late = true
    controller.abort()
  }, EDGE_TIME_LIMIT)
  const cancel = () => controller.abort()
  if (signal?.aborted) cancel()
  signal?.addEventListener('abort', cancel)
  try {
    const response = await fetch(`${MARKET_EDGE_URL}${path}`, {
      body: JSON.stringify(body),
      headers: { 'content-type': 'application/json' },
      method: 'POST',
      signal: controller.signal,
    })
    const answer = await readJson(response)
    // An answer cut short by the time limit is no answer.
    if (late) throw new SwapProblem('unavailable', 'timeout')
    return { body: answer, ok: response.ok, status: response.status }
  } catch (error) {
    throw late ? new SwapProblem('unavailable', 'timeout') : error
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', cancel)
  }
}

export interface OrderQuery {
  inputMint: string
  outputMint: string
  amount: bigint
  /** With the wallet the answer carries the transaction to sign; without it, the price only. */
  userPublicKey?: string
}

export async function fetchSwapOrder(query: OrderQuery, signal?: AbortSignal): Promise<SwapOrder> {
  const answer = await postSwap(
    '/swap/order',
    {
      amount: query.amount.toString(),
      inputMint: query.inputMint,
      outputMint: query.outputMint,
      ...(query.userPublicKey ? { userPublicKey: query.userPublicKey } : {}),
    },
    signal,
  )
  if (!answer.ok) throw problemFrom(answer.status, answer.body)
  const order = parseSwapOrder(answer.body)
  if (!order) throw new SwapProblem('unavailable', 'unreadable_order')
  // An order for other tokens or another amount is not the one asked for. Nothing after this could
  // tell: the screen names the tokens the person chose, and the check before the wallet holds the
  // transaction to the order's own mints.
  if (order.inputMint !== query.inputMint || order.outputMint !== query.outputMint || order.inAmount !== query.amount)
    throw new SwapProblem('unavailable', 'other_order')
  return order
}

/** Sends a stock order the wallet signed; `null` means the provider did not say yet (contract: 202). */
export async function submitSwap(transaction: string): Promise<string | null> {
  const answer = await postSwap('/swap/submit', { transaction })
  if (answer.status === 202) return null
  if (!answer.ok) throw problemFrom(answer.status, answer.body)
  return textOf(answer.body.signature)
}

/** The provider's status of a stock order; `expired`, `failed` and `closed` are final. */
export type OrderStatus = 'pending' | 'expired' | 'failed' | 'open' | 'pendingClose' | 'closed' | 'unknown'

/** What happened to a final order's input, from Edge's sums; `mismatch` when they do not add up. */
export type OrderOutcome = 'filled' | 'filled_partly' | 'returned' | 'mismatch'

export interface OrderState {
  status: OrderStatus
  outcome: OrderOutcome | null
}

/** The order a state is asked for: Edge sums its fills against the order's mints and input. */
export interface OrderStateQuery {
  signature: string
  inputMint: string
  outputMint: string
  /** The order's input in the smallest units, as sent to `/swap/order`. */
  inAmount: bigint
  lastValidBlockHeight: number | null
}

export const ORDER_NOT_KNOWN: OrderState = { outcome: null, status: 'unknown' }
const STATUSES: readonly OrderStatus[] = ['pending', 'expired', 'failed', 'open', 'pendingClose', 'closed']
const OUTCOMES: readonly OrderOutcome[] = ['filled', 'filled_partly', 'returned', 'mismatch']

/** Reads Edge's answer; anything it does not know is "not known yet", never a result. */
export function parseOrderState(body: unknown): OrderState {
  const data = objectOf(objectOf(body).data)
  const status = STATUSES.find((known) => known === data.status)
  if (!status) return ORDER_NOT_KNOWN
  // No outcome is an Edge that does not send one; an outcome it does not know claims nothing.
  if (data.outcome === undefined || data.outcome === null) return { outcome: null, status }
  const outcome = OUTCOMES.find((known) => known === data.outcome)
  return outcome ? { outcome, status } : ORDER_NOT_KNOWN
}

/**
 * The state of an asynchronous stock order. A refused or unreadable answer claims nothing, and so
 * does no answer at all: the screen asks again, and never takes a lost request for a result.
 */
export async function fetchOrderState(query: OrderStateQuery): Promise<OrderState> {
  try {
    const answer = await postSwap('/swap/order-status', {
      inAmount: query.inAmount.toString(),
      inputMint: query.inputMint,
      outputMint: query.outputMint,
      signature: query.signature,
      ...(query.lastValidBlockHeight === null ? {} : { lastValidBlockHeight: query.lastValidBlockHeight }),
    })
    return answer.ok ? parseOrderState(answer.body) : ORDER_NOT_KNOWN
  } catch {
    return ORDER_NOT_KNOWN
  }
}

/** How a stock order ended, as far as the screen may say; `null` while it is still going. */
export type OrderEnd = 'closed' | 'returned' | 'failed' | 'expired' | 'unknown'

/** `seenOpen`: the order was open or closing at some point, so the provider held its input. */
export function orderEnd(state: OrderState, seenOpen = false): OrderEnd | null {
  // Numbers that do not add up claim nothing, whatever the status says: never "failed", never "done".
  if (state.outcome === 'mismatch') return 'unknown'
  if (state.status === 'closed') return state.outcome === 'returned' ? 'returned' : 'closed'
  if (state.status === 'failed' || state.status === 'expired') {
    // Both say nothing moved. An outcome says otherwise, and an order once open had its input with
    // the provider: neither can be told to the person as "only the network fee was taken".
    return state.outcome === null && !seenOpen ? state.status : 'unknown'
  }
  return null
}
