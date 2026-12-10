import { describe, expect, it, jest } from '@jest/globals'

import { SWAP_COPY } from '@/features/swap/swap-copy'
import { copyIn, UI_LANGUAGES } from '@/i18n/language'

// The account store reads the phone's storage; these tests need only the dictionaries.
jest.mock('@/features/account/data-access/account-store', () => ({ useReaderLanguage: () => 'en' }))

// What opening a token account costs is the network's figure, not the copy's: the network changes
// it (rent per byte fell in December 2026). The info under the row names the figure the simulation
// of this very swap found, the same one the row shows — in every interface language.

const SOL_FIGURE = /\d[.,]\d+\s*SOL/

describe('swap copy', () => {
  it.each(UI_LANGUAGES)('%s: the new account info names the figure it is given', (lang) => {
    const copy = copyIn(SWAP_COPY, lang)
    expect(typeof copy.newAccountInfo).toBe('function')
    expect(copy.newAccountInfo('0.000754475 SOL')).toContain('0.000754475 SOL')
  })

  it.each(UI_LANGUAGES)('%s: no text holds a SOL amount of its own', (lang) => {
    for (const value of Object.values(copyIn(SWAP_COPY, lang))) {
      if (typeof value === 'string') expect(value).not.toMatch(SOL_FIGURE)
    }
  })
})
