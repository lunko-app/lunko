import { describe, expect, it, jest } from '@jest/globals'

import { parseSwapOrder, problemFrom } from './swap-edge'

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

  it('turns refusals into plain problems, never the provider text', () => {
    expect(problemFrom(422, { error: 'order_rejected', reason: 'route_not_found' }).code).toBe('no_route')
    expect(problemFrom(422, { error: 'submit_rejected', reason: 'blockhash_expired' }).code).toBe('expired')
    expect(problemFrom(422, { error: 'order_rejected', reason: 'other' }).code).toBe('rejected')
    expect(problemFrom(400, { error: 'invalid_query' }).code).toBe('invalid')
    expect(problemFrom(503, {}).code).toBe('unavailable')
  })
})
