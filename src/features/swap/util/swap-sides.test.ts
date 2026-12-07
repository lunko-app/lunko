import { describe, expect, it } from '@jest/globals'

import { SOL_MINT, startingMints, USDC_MINT } from './swap-sides'

const BONK = 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263'
const NVDA = 'Xsc9qvGR1efVDFGLrVsmkzv3qi45LTBjeUKSPmx9qEh'

describe('starting sides', () => {
  it('buys SOL with USDC and sells it for USDC', () => {
    expect(startingMints('buy', SOL_MINT, 'coin')).toEqual([USDC_MINT, SOL_MINT])
    expect(startingMints('sell', SOL_MINT, 'coin')).toEqual([SOL_MINT, USDC_MINT])
  })

  it('trades a token against SOL', () => {
    expect(startingMints('buy', BONK, 'token')).toEqual([SOL_MINT, BONK])
    expect(startingMints('sell', BONK, 'token')).toEqual([BONK, SOL_MINT])
  })

  it('trades a stock against USDC', () => {
    expect(startingMints('buy', NVDA, 'stock')).toEqual([USDC_MINT, NVDA])
    expect(startingMints('sell', NVDA, 'stock')).toEqual([NVDA, USDC_MINT])
  })

  it('buys USDC with SOL', () => {
    expect(startingMints('buy', USDC_MINT, 'coin')).toEqual([SOL_MINT, USDC_MINT])
  })

  it('opens a plain swap from SOL to USDC', () => {
    expect(startingMints('swap', undefined, undefined)).toEqual([SOL_MINT, USDC_MINT])
    expect(startingMints('buy', undefined, undefined)).toEqual([SOL_MINT, USDC_MINT])
  })
})
