import {
  fetchOrderState,
  ORDER_NOT_KNOWN,
  orderEnd,
  type OrderEnd,
  type OrderState,
  type OrderStateQuery,
  type SwapOrder,
} from '@/features/swap/data-access/swap-edge'

// Waiting for a stock order to end (contract: server/edge/README.md, `POST /swap/order-status`).
// What cannot be read is "not known yet" and the waiting goes on; the wait ends in a final word from
// Edge or, when the time is up, in "placed" or "not known yet" — never in a result Edge did not give.

/** The status query for a placed order: its own mints and input, as they went to `/swap/order`. */
export function orderStateQuery(placed: SwapOrder, signature: string, deadline: bigint | null): OrderStateQuery {
  return {
    inAmount: placed.inAmount,
    inputMint: placed.inputMint,
    lastValidBlockHeight: deadline === null ? null : Number(deadline),
    outputMint: placed.outputMint,
    signature,
  }
}

export interface OrderWait {
  /** Edge's final word, or `placed` when the order is open and still going, or `unknown`. */
  end: OrderEnd | 'placed'
  /** The order was open or closing at some point: kept for the next "Check again". */
  opened: boolean
}

export async function waitForOrder(
  query: OrderStateQuery,
  {
    every,
    limit,
    now = Date.now,
    opened: openedBefore = false,
    readState = fetchOrderState,
    sleep,
  }: {
    every: number
    limit: number
    now?: () => number
    opened?: boolean
    readState?: (query: OrderStateQuery) => Promise<OrderState>
    sleep: (ms: number) => Promise<unknown>
  },
): Promise<OrderWait> {
  const until = now() + limit
  let opened = openedBefore
  while (now() < until) {
    await sleep(every)
    // A check that fails is one more "not known yet", never the end of the wait.
    const state = await readState(query).catch(() => ORDER_NOT_KNOWN)
    if (state.status === 'open' || state.status === 'pendingClose') opened = true
    const end = orderEnd(state, opened)
    if (end) return { end, opened }
  }
  return { end: opened ? 'placed' : 'unknown', opened }
}
