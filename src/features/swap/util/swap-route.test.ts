import { describe, expect, it } from '@jest/globals'

import { routeOf } from './swap-route'

describe('the swap route line', () => {
  it('names each venue once, in the provider’s order', () => {
    expect(routeOf(['DFlow JIT Router', 'Whirlpools'])).toBe('DFlow JIT Router, Whirlpools')
    expect(routeOf(['Whirlpools', 'Whirlpools'])).toBe('Whirlpools')
    expect(routeOf(['PancakeSwap', 'Whirlpools', 'Raydium AMM'])).toBe('PancakeSwap, Whirlpools, Raydium AMM')
  })

  it('says DFlow when an order priced by quote lists no venue', () => {
    expect(routeOf([])).toBe('DFlow')
    expect(routeOf([' '])).toBe('DFlow')
  })
})
