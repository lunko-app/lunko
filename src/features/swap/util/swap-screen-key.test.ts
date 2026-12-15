import { describe, expect, it } from '@jest/globals'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { swapScreenKey } from './swap-screen-key'

describe('swap screen key', () => {
  it('changes with the asset, the side or the amount a new open asks for', () => {
    const nvda = swapScreenKey({ kind: 'stock', mint: 'Xs-nvda', side: 'buy', symbol: 'NVDAx', targetAmount: '1' })
    const skr = swapScreenKey({ kind: 'token', mint: 'SKR-mint', side: 'buy', symbol: 'SKR', targetAmount: '5' })
    expect(nvda).not.toBe(skr)
    expect(swapScreenKey({ mint: 'SKR-mint', side: 'buy', targetAmount: '5' })).not.toBe(
      swapScreenKey({ mint: 'SKR-mint', side: 'buy', targetAmount: '100' }),
    )
    expect(swapScreenKey({ mint: 'SKR-mint', side: 'buy' })).not.toBe(swapScreenKey({ mint: 'SKR-mint', side: 'sell' }))
  })

  it('stays the same for the same open, so a re-render keeps what the person typed', () => {
    const open = { kind: 'token', mint: 'SKR-mint', side: 'buy', symbol: 'SKR', targetAmount: '5' }
    expect(swapScreenKey({ ...open })).toBe(swapScreenKey(open))
    expect(swapScreenKey({})).toBe(swapScreenKey({}))
  })

  it('is the key of the swap route', () => {
    const route = readFileSync(join(__dirname, '..', '..', '..', 'app', '(wallet)', 'swap.tsx'), 'utf8')
    expect(route).toContain('<SwapFeatureScreen key={swapScreenKey(params)} onBack={back} />')
  })
})
