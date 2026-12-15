import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals'

import { landingDeadline } from '../util/swap-deadline'
import {
  EDGE_TIME_LIMIT,
  fetchOrderState,
  fetchSwapOrder,
  ORDER_NOT_KNOWN,
  orderEnd,
  type OrderState,
  parseOrderState,
  parseSwapOrder,
  problemFrom,
  submitSwap,
  SwapProblem,
} from './swap-edge'

// Hoisted above the imports by Jest: the swap client reads the Edge address from the app config.
jest.mock('@/core/config', () => ({ EDGE_URL: 'http://edge.test', MARKET_EDGE_URL: 'http://edge.test' }))

const ORDER = {
  asOf: '2026-12-07T00:23:43.315Z',
  data: {
    contextSlot: 478382723,
    inAmount: '10000000',
    inputMint: 'So11111111111111111111111111111111111111112',
    minOutAmount: '611619',
    outAmount: '612844',
    outputMint: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
    priceImpactPct: '0',
    prioritizationFeeLamports: 15000,
    routePlan: [{ venue: 'Raydium CLMM' }, { venue: 'Orca Whirlpool' }],
    slippageBps: 20,
  },
  execution: 'sync',
  stock: null,
  submit: 'rpc',
}

describe('swap orders', () => {
  it('reads a price-only order in smallest units', () => {
    const order = parseSwapOrder(ORDER)
    expect(order?.inAmount).toBe(10_000_000n)
    expect(order?.outAmount).toBe(612_844n)
    expect(order?.minOutAmount).toBe(611_619n)
    expect(order?.priorityFeeLamports).toBe(15_000n)
    expect(order?.transaction).toBeNull()
    expect(order?.venues).toEqual(['Raydium CLMM', 'Orca Whirlpool'])
    expect(order?.execution).toBe('sync')
    expect(order?.submit).toBe('rpc')
    expect(order?.uiMultiplier).toBeNull()
  })

  it('reads a stock order that settles in two steps', () => {
    const order = parseSwapOrder({
      ...ORDER,
      data: { ...ORDER.data, scaledUiMultiplier: 1.0011170045787927, transaction: 'AQAB' },
      execution: 'async',
      stock: { provider: 'backpack', ticker: 'NVDA' },
      submit: 'edge',
    })
    expect(order?.execution).toBe('async')
    expect(order?.submit).toBe('edge')
    expect(order?.stock).toEqual({ provider: 'backpack', ticker: 'NVDA' })
    expect(order?.transaction).toBe('AQAB')
    // A scaled token pays raw units below its quote; the multiplier puts them back in its terms.
    expect(order?.uiMultiplier).toBe(1.0011170045787927)
  })

  it('ignores a multiplier that is not a positive number', () => {
    for (const scaledUiMultiplier of [0, -1, 'abc', null]) {
      expect(parseSwapOrder({ ...ORDER, data: { ...ORDER.data, scaledUiMultiplier } })?.uiMultiplier).toBeNull()
    }
  })

  it('refuses an answer without amounts', () => {
    expect(parseSwapOrder({ data: { inputMint: 'a', outputMint: 'b' } })).toBeNull()
    expect(parseSwapOrder(null)).toBeNull()
  })

  it('takes a slot or a block height only as a whole number', () => {
    const read = (contextSlot: unknown, lastValidBlockHeight: unknown) =>
      parseSwapOrder({ ...ORDER, data: { ...ORDER.data, contextSlot, lastValidBlockHeight } })
    expect(read(478382723, 350000150)).toMatchObject({ contextSlot: 478382723, lastValidBlockHeight: 350000150 })
    for (const odd of [350000150.5, -1, 'tall', 2 ** 60, null]) {
      const order = read(odd, odd)
      expect(order).toMatchObject({ contextSlot: null, lastValidBlockHeight: null })
      // The screen counts blocks in BigInt: a height it cannot count must never reach it.
      expect(() => landingDeadline(order?.lastValidBlockHeight ?? null, 350_000_000n)).not.toThrow()
    }
  })

  it('turns refusals into plain problems, never the provider text', () => {
    expect(problemFrom(422, { error: 'order_rejected', reason: 'route_not_found' }).code).toBe('no_route')
    // Edge 0.3.13 refuses a stock order where stocks are not sold; the reason no_route is for older apps.
    expect(problemFrom(422, { error: 'stocks_unavailable_here', place: 'listed', reason: 'no_route' }).code).toBe(
      'unavailable_here',
    )
    expect(problemFrom(422, { error: 'submit_rejected', reason: 'blockhash_expired' }).code).toBe('expired')
    expect(problemFrom(422, { error: 'order_rejected', reason: 'other' }).code).toBe('rejected')
    expect(problemFrom(400, { error: 'invalid_query' }).code).toBe('invalid')
    expect(problemFrom(503, {}).code).toBe('unavailable')
  })
})

describe('swap requests', () => {
  const SOL = 'So11111111111111111111111111111111111111112'
  const USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v'
  const WALLET = '9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM'
  const SIGNATURE = '5VERv8NMvzbJMEkV8xnrLkEaWRtSz9CosKDYjCJjBRnbJLgp8uirBgmQpjKhoR4tjF3ZpRzrFmBV6UjKdiSZkQUW'
  const realFetch = globalThis.fetch

  afterEach(() => {
    globalThis.fetch = realFetch
  })

  /** Answers every request with this status and body, and keeps what was asked. */
  function edgeAnswers(status: number, body: unknown) {
    const calls: { body: unknown; init: RequestInit; url: string }[] = []
    globalThis.fetch = (async (url: string, init: RequestInit) => {
      calls.push({ body: JSON.parse(String(init.body)), init, url })
      return { json: async () => body, ok: status >= 200 && status < 300, status } as Response
    }) as typeof fetch
    return calls
  }

  it('asks for an order with a POST body, the wallet never in the address', async () => {
    const calls = edgeAnswers(200, ORDER)
    await fetchSwapOrder({ amount: 10_000_000n, inputMint: SOL, outputMint: USDC, userPublicKey: WALLET })
    expect(calls).toHaveLength(1)
    const [call] = calls
    expect(call?.url).toBe('http://edge.test/swap/order')
    expect(call?.init.method).toBe('POST')
    expect(call?.init.headers).toEqual({ 'content-type': 'application/json' })
    expect(call?.body).toEqual({ amount: '10000000', inputMint: SOL, outputMint: USDC, userPublicKey: WALLET })
  })

  it('asks for a price without a wallet when none is connected', async () => {
    const calls = edgeAnswers(200, ORDER)
    await fetchSwapOrder({ amount: 10_000_000n, inputMint: SOL, outputMint: USDC })
    expect(calls[0]?.body).toEqual({ amount: '10000000', inputMint: SOL, outputMint: USDC })
  })

  const STOCK = 'Xsc9qvGR1efVDFGLrVsmkzv3qi45LTBjeUKSPmx9qEh'
  const STOCK_ORDER = { inAmount: 5_000_000n, inputMint: USDC, outputMint: STOCK, signature: SIGNATURE }

  it('refuses an order for other tokens or another amount', async () => {
    const BONK = 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263'
    const stockQuery = { amount: 5_000_000n, inputMint: USDC, outputMint: STOCK, userPublicKey: WALLET }
    const stockAnswer = { ...ORDER, data: { ...ORDER.data, inAmount: '5000000', inputMint: USDC, outputMint: STOCK } }
    edgeAnswers(200, stockAnswer)
    await expect(fetchSwapOrder(stockQuery)).resolves.toMatchObject({ inputMint: USDC, outputMint: STOCK })
    // Asked for a stock, answered with a meme coin: the screen would still say the stock.
    for (const data of [
      { outputMint: BONK },
      { inputMint: BONK },
      { inputMint: STOCK, outputMint: USDC },
      { inAmount: '4000000' },
    ]) {
      edgeAnswers(200, { ...stockAnswer, data: { ...stockAnswer.data, ...data } })
      await expect(fetchSwapOrder(stockQuery)).rejects.toMatchObject({ code: 'unavailable', reason: 'other_order' })
    }
  })

  it('reads an order state it could not get as not known yet', async () => {
    globalThis.fetch = (async () => {
      throw new TypeError('Network request failed')
    }) as typeof fetch
    expect(await fetchOrderState({ ...STOCK_ORDER, lastValidBlockHeight: null })).toEqual(ORDER_NOT_KNOWN)
  })

  describe('when Edge does not answer', () => {
    /** An Edge that never answers: a request ends only when it is cancelled. */
    function silentEdge() {
      globalThis.fetch = ((_url: string, init: RequestInit) =>
        new Promise((_resolve, reject) => {
          init.signal?.addEventListener('abort', () =>
            reject(Object.assign(new Error('The operation was aborted'), { name: 'AbortError' })),
          )
        })) as typeof fetch
    }

    beforeEach(() => {
      jest.useFakeTimers()
      silentEdge()
    })
    afterEach(() => {
      jest.useRealTimers()
    })

    it('gives up on an order, a submit and an order state after the time limit', async () => {
      const order = fetchSwapOrder({ amount: 10_000_000n, inputMint: SOL, outputMint: USDC }).catch((error) => error)
      const sent = submitSwap('AQAB').catch((error) => error)
      const state = fetchOrderState({ ...STOCK_ORDER, lastValidBlockHeight: null })
      await jest.advanceTimersByTimeAsync(EDGE_TIME_LIMIT)
      expect(await order).toMatchObject({ code: 'unavailable', reason: 'timeout' })
      expect(await sent).toMatchObject({ code: 'unavailable', reason: 'timeout' })
      expect(await state).toEqual(ORDER_NOT_KNOWN)
    })

    it('waits the whole time limit first', async () => {
      let ended = false
      void submitSwap('AQAB')
        .catch(() => undefined)
        .finally(() => {
          ended = true
        })
      await jest.advanceTimersByTimeAsync(EDGE_TIME_LIMIT - 1)
      expect(ended).toBe(false)
      await jest.advanceTimersByTimeAsync(1)
      expect(ended).toBe(true)
    })

    it('keeps a cancel by the caller a cancel', async () => {
      const controller = new AbortController()
      const order = fetchSwapOrder({ amount: 10_000_000n, inputMint: SOL, outputMint: USDC }, controller.signal).catch(
        (error: unknown) => error,
      )
      controller.abort()
      const error = await order
      expect(error).not.toBeInstanceOf(SwapProblem)
      expect(error).toMatchObject({ name: 'AbortError' })
    })
  })

  /**
   * Edge's order-status route as its contract reads (server/edge/README.md): without the signature, the
   * order's two mints and its input as an integer string it answers 400, as Edge does.
   */
  function orderStatusEdge(data: unknown) {
    const calls: Record<string, unknown>[] = []
    const base58 = (value: unknown, min: number, max: number) =>
      typeof value === 'string' && new RegExp(`^[1-9A-HJ-NP-Za-km-z]{${min},${max}}$`).test(value)
    globalThis.fetch = (async (_url: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body)) as Record<string, unknown>
      calls.push(body)
      const height = body.lastValidBlockHeight
      const valid =
        base58(body.signature, 64, 90) &&
        base58(body.inputMint, 32, 44) &&
        base58(body.outputMint, 32, 44) &&
        body.inputMint !== body.outputMint &&
        typeof body.inAmount === 'string' &&
        /^[1-9][0-9]{0,19}$/.test(body.inAmount) &&
        (height === undefined || (Number.isSafeInteger(height) && Number(height) >= 0))
      return (
        valid
          ? { json: async () => ({ data }), ok: true, status: 200 }
          : { json: async () => ({ error: 'invalid_request' }), ok: false, status: 400 }
      ) as Response
    }) as typeof fetch
    return calls
  }

  it('asks for an order state with the order in the body, the signature never in the address', async () => {
    const calls = edgeAnswers(200, { data: { outcome: null, status: 'pending' } })
    const state = await fetchOrderState({ ...STOCK_ORDER, lastValidBlockHeight: 350_000_150 })
    expect(state).toEqual({ outcome: null, status: 'pending' })
    expect(calls[0]?.url).toBe('http://edge.test/swap/order-status')
    expect(calls[0]?.init.method).toBe('POST')
    expect(calls[0]?.body).toEqual({
      inAmount: '5000000',
      inputMint: USDC,
      lastValidBlockHeight: 350_000_150,
      outputMint: STOCK,
      signature: SIGNATURE,
    })

    await fetchOrderState({ ...STOCK_ORDER, lastValidBlockHeight: null })
    expect(calls[1]?.body).toEqual({ inAmount: '5000000', inputMint: USDC, outputMint: STOCK, signature: SIGNATURE })
  })

  it('gets an answer from an Edge that refuses a body without the order', async () => {
    const calls = orderStatusEdge({ outcome: 'filled', status: 'closed' })
    expect(await fetchOrderState({ ...STOCK_ORDER, lastValidBlockHeight: 350_000_150 })).toEqual({
      outcome: 'filled',
      status: 'closed',
    })
    expect(await fetchOrderState({ ...STOCK_ORDER, lastValidBlockHeight: null })).toEqual({
      outcome: 'filled',
      status: 'closed',
    })
    expect(calls).toHaveLength(2)
  })

  it('reads a refused or unreadable order state as not known yet', async () => {
    const unknown: OrderState = { outcome: null, status: 'unknown' }
    edgeAnswers(404, { error: 'no_order' })
    expect(await fetchOrderState({ ...STOCK_ORDER, lastValidBlockHeight: null })).toEqual(unknown)
    edgeAnswers(400, { error: 'invalid_request' })
    expect(await fetchOrderState({ ...STOCK_ORDER, lastValidBlockHeight: null })).toEqual(unknown)
    expect(parseOrderState({ data: { outcome: 'filled', status: 'settled' } })).toEqual(unknown)
    expect(parseOrderState(null)).toEqual(unknown)
  })

  it('claims nothing from an outcome it does not know', () => {
    for (const status of ['closed', 'failed', 'expired']) {
      for (const outcome of ['paid', '', 42, {}]) {
        const state = parseOrderState({ data: { outcome, status } })
        expect(state).toEqual(ORDER_NOT_KNOWN)
        // Not a result: the screen keeps waiting, and never says "only the network fee was taken".
        expect(orderEnd(state)).toBeNull()
      }
    }
    // No outcome at all is an Edge that does not send one: the status decides, as before.
    expect(parseOrderState({ data: { status: 'failed' } })).toEqual({ outcome: null, status: 'failed' })
    expect(parseOrderState({ data: { outcome: null, status: 'closed' } })).toEqual({ outcome: null, status: 'closed' })
  })

  it('sends a signed stock order in the body', async () => {
    const calls = edgeAnswers(200, { signature: SIGNATURE })
    expect(await submitSwap('AQAB')).toBe(SIGNATURE)
    expect(calls[0]?.url).toBe('http://edge.test/swap/submit')
    expect(calls[0]?.init.method).toBe('POST')
    expect(calls[0]?.body).toEqual({ transaction: 'AQAB' })
  })
})

describe('how a stock order ends', () => {
  const end = (status: OrderState['status'], outcome: OrderState['outcome'] = null) => orderEnd({ outcome, status })

  it('ends a closed order by what happened to its input', () => {
    expect(end('closed', 'filled')).toBe('closed')
    expect(end('closed', 'filled_partly')).toBe('closed')
    expect(end('closed', 'returned')).toBe('returned')
    // An Edge without an outcome: the balance decides on the screen, as before.
    expect(end('closed')).toBe('closed')
  })

  it('says failed or expired only when nothing moved', () => {
    expect(end('failed')).toBe('failed')
    expect(end('expired')).toBe('expired')
  })

  it('never calls numbers that do not add up a result', () => {
    expect(end('failed', 'mismatch')).toBe('unknown')
    expect(end('expired', 'mismatch')).toBe('unknown')
    expect(end('closed', 'mismatch')).toBe('unknown')
  })

  it('never says failed or expired of an order once open, or of one whose input moved', () => {
    expect(orderEnd({ outcome: null, status: 'failed' }, true)).toBe('unknown')
    expect(orderEnd({ outcome: null, status: 'expired' }, true)).toBe('unknown')
    for (const outcome of ['filled', 'filled_partly', 'returned'] as const) {
      expect(end('failed', outcome)).toBe('unknown')
      expect(end('expired', outcome)).toBe('unknown')
    }
    // A closed order still ends by its outcome, open before or not.
    expect(orderEnd({ outcome: 'filled', status: 'closed' }, true)).toBe('closed')
    expect(orderEnd({ outcome: 'returned', status: 'closed' }, true)).toBe('returned')
  })

  it('keeps waiting while the order is still going', () => {
    for (const status of ['pending', 'open', 'pendingClose', 'unknown'] as const) expect(end(status)).toBeNull()
  })
})
