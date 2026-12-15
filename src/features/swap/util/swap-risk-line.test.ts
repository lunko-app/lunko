import { describe, expect, it } from '@jest/globals'

import { swapRiskLine } from './swap-risk-line'

describe('the risk line on the swap screen', () => {
  it('says nothing for a calm card', () => {
    expect(swapRiskLine('calm', false)).toBe('none')
    expect(swapRiskLine('calm', true)).toBe('none')
  })

  it('keeps a caution about an unknown token and drops it for SOL, a regulated stablecoin or a stock', () => {
    expect(swapRiskLine('caution', false)).toBe('caution')
    expect(swapRiskLine('caution', true)).toBe('none')
  })

  it('always keeps a danger and an unread check, which need the tick, for every token', () => {
    for (const known of [false, true]) {
      expect(swapRiskLine('danger', known)).toBe('danger')
      expect(swapRiskLine('unknown', known)).toBe('unknown')
      expect(swapRiskLine('checking', known)).toBe('checking')
      expect(swapRiskLine('none', known)).toBe('none')
    }
  })
})
