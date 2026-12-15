import { describe, expect, it } from '@jest/globals'

import { quoteForRow, selectionKey, shownQuoteForList, type ShownQuote } from './market-selection'

// One price per screen: beside the asset, its row in the list shows the asset's own figures.

const nvda = { change24h: -0.2, id: 'nvdax-mint', kind: 'stock' as const, price: 127.97 }
const shown = (over: Partial<ShownQuote> = {}): ShownQuote => ({
  change24h: -1.0,
  key: selectionKey('stock', 'nvdax-mint'),
  price: 127.9,
  ...over,
})

describe('the row of the asset shown beside the list', () => {
  it('takes the price and the change from the asset beside it, both from the same answer', () => {
    expect(quoteForRow(nvda, shown())).toEqual({ change24h: -1.0, price: 127.9 })
  })

  it('keeps its own change out even when the asset has no change to show', () => {
    expect(quoteForRow(nvda, shown({ change24h: null }))).toEqual({ change24h: null, price: 127.9 })
  })

  it('shows the list figures until the asset beside it has a price', () => {
    expect(quoteForRow(nvda, shown({ change24h: null, price: null }))).toEqual({ change24h: -0.2, price: 127.97 })
  })

  it('leaves every other row, and every row on a phone, with the list figures', () => {
    const other = { change24h: 2.5, id: 'tslax-mint', kind: 'stock' as const, price: 250 }
    expect(quoteForRow(other, shown())).toEqual({ change24h: 2.5, price: 250 })
    expect(quoteForRow({ ...nvda, kind: 'token' }, shown())).toEqual({ change24h: -0.2, price: 127.97 })
    expect(quoteForRow(nvda, null)).toEqual({ change24h: -0.2, price: 127.97 })
  })
})

describe('the rows of Rising and Falling', () => {
  it("keep the list's own figures, so a row's sign always matches the list it stands in", () => {
    // The list put NVDAx in Rising at +0.4 %; the asset's fresher answer beside it says −1.0 %.
    const rising = { ...nvda, change24h: 0.4 }
    for (const mode of ['gainers', 'losers']) {
      expect(quoteForRow(rising, shownQuoteForList(mode, shown()))).toEqual({ change24h: 0.4, price: 127.97 })
    }
    for (const mode of ['cap', 'volume', 'trending']) {
      expect(quoteForRow(rising, shownQuoteForList(mode, shown()))).toEqual({ change24h: -1.0, price: 127.9 })
    }
  })
})
