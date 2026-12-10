import { describe, expect, it } from '@jest/globals'

import { SWAP_COPY } from '@/features/swap/swap-copy'

// What opening a token account costs is the network's figure, not the copy's: the network changes
// it (rent per byte fell in December 2026). The info under the row names the figure the simulation
// of this very swap found, the same one the row shows.

const SOL_FIGURE = /\d[.,]\d+\s*SOL/

describe('swap copy', () => {
  it.each(Object.entries(SWAP_COPY))('%s: the new account info names the figure it is given', (_lang, copy) => {
    expect(typeof copy.newAccountInfo).toBe('function')
    expect(copy.newAccountInfo('0.000754475 SOL')).toContain('0.000754475 SOL')
  })

  it.each(Object.entries(SWAP_COPY))('%s: no text holds a SOL amount of its own', (_lang, copy) => {
    for (const value of Object.values(copy)) {
      if (typeof value === 'string') expect(value).not.toMatch(SOL_FIGURE)
    }
  })
})
