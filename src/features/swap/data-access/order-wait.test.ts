import { describe, expect, it, jest } from '@jest/globals'

import { orderStateQuery, waitForOrder } from './order-wait'
import type { OrderState, OrderStateQuery, SwapOrder } from './swap-edge'

// Hoisted above the imports by Jest: the swap client reads the Edge address from the app config.
jest.mock('@/core/config', () => ({ EDGE_URL: 'http://edge.test', MARKET_EDGE_URL: 'http://edge.test' }))

const USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v'
const STOCK = 'Xsc9qvGR1efVDFGLrVsmkzv3qi45LTBjeUKSPmx9qEh'
const SIGNATURE = '5VERv8NMvzbJMEkV8xnrLkEaWRtSz9CosKDYjCJjBRnbJLgp8uirBgmQpjKhoR4tjF3ZpRzrFmBV6UjKdiSZkQUW'

/** A stock buy as the screen placed it: 5 USDC into the stock. */
const PLACED: SwapOrder = {
  asOf: '2026-12-07T12:00:00.000Z',
  contextSlot: null,
  execution: 'async',
  inAmount: 5_000_000n,
  inputMint: USDC,
  lastValidBlockHeight: 350_000_000,
  minOutAmount: 27_000n,
  outAmount: 27_300n,
  outputMint: STOCK,
  priceImpactPct: null,
  priorityFeeLamports: null,
  slippageBps: null,
  stock: { provider: 'backpack', ticker: 'NVDA' },
  submit: 'edge',
  transaction: 'AQAB',
  uiMultiplier: null,
  venues: [],
}

describe('the order-status query', () => {
  it('asks for the order that was placed: its own mints, in their order, and its input', () => {
    expect(orderStateQuery(PLACED, SIGNATURE, 350_000_150n)).toEqual({
      inAmount: 5_000_000n,
      inputMint: USDC,
      lastValidBlockHeight: 350_000_150,
      outputMint: STOCK,
      signature: SIGNATURE,
    })
    expect(orderStateQuery(PLACED, SIGNATURE, null).lastValidBlockHeight).toBeNull()
  })
})

describe('waiting for a stock order', () => {
  const state = (status: OrderState['status'], outcome: OrderState['outcome'] = null): OrderState => ({
    outcome,
    status,
  })

  /** Edge's answers in turn, the last one again and again; the clock moves only while the wait sleeps. */
  async function wait(answers: (OrderState | Error)[], opened = false) {
    let clock = 0
    const asked: OrderStateQuery[] = []
    const result = await waitForOrder(orderStateQuery(PLACED, SIGNATURE, null), {
      every: 3_000,
      limit: 30_000,
      now: () => clock,
      opened,
      readState: async (query) => {
        const answer = answers[Math.min(asked.length, answers.length - 1)]
        asked.push(query)
        if (answer instanceof Error) throw answer
        if (!answer) throw new Error('no answer given')
        return answer
      },
      sleep: async (ms) => {
        clock += ms
      },
    })
    return { ...result, asked: asked.length }
  }

  it('keeps waiting when a check fails, and ends on the next answer', async () => {
    await expect(wait([new Error('Network request failed'), state('closed', 'filled')])).resolves.toEqual({
      asked: 2,
      end: 'closed',
      opened: false,
    })
  })

  it('says not known yet when nothing could be read in time', async () => {
    await expect(wait([new Error('Network request failed')])).resolves.toEqual({
      asked: 10,
      end: 'unknown',
      opened: false,
    })
  })

  it('says placed when the order is open and still going', async () => {
    await expect(wait([state('pending'), state('open')])).resolves.toMatchObject({ end: 'placed', opened: true })
  })

  it('ends a closed order by its outcome', async () => {
    await expect(wait([state('open'), state('closed', 'returned')])).resolves.toMatchObject({ end: 'returned' })
  })

  it('does not take failed or expired for a result once the order was open', async () => {
    await expect(wait([state('open'), state('failed')])).resolves.toEqual({ asked: 2, end: 'unknown', opened: true })
    // "Check again" remembers an order it saw open before.
    await expect(wait([state('expired')], true)).resolves.toMatchObject({ end: 'unknown', opened: true })
    // Never open: nothing moved, as Edge says.
    await expect(wait([state('pending'), state('failed')])).resolves.toMatchObject({ end: 'failed', opened: false })
  })
})
