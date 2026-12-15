import { describe, expect, it } from '@jest/globals'

import { moneyRowSource } from './money-row-source'

const gecko = { text: 'Data provided by CoinGecko', url: 'https://www.coingecko.com/' }
const search = { asOf: '2026-12-15T10:05:00.000Z', attribution: [gecko], stale: false }
const rate = { asOf: '2026-12-15T10:01:00.000Z', attribution: [gecko], perUsd: 41.2 }

describe('the source line under a price in a chat money row', () => {
  it('draws no line when no market figure is shown', () => {
    expect(moneyRowSource({ currency: 'uah', priced: false, rate, search })).toBeNull()
  })

  it('names the search answer and its time for a dollar price', () => {
    expect(moneyRowSource({ currency: 'usd', priced: true, rate: null, search })).toEqual({
      asOf: search.asOf,
      attribution: [gecko],
      stale: false,
    })
  })

  it('takes the older of the price and the exchange rate times, each source once', () => {
    expect(moneyRowSource({ currency: 'uah', priced: true, rate, search })).toEqual({
      asOf: rate.asOf,
      attribution: [gecko],
      stale: false,
    })
  })

  it('keeps the stale mark of a cached answer', () => {
    expect(
      moneyRowSource({ currency: 'usd', priced: true, rate: null, search: { ...search, stale: true } })?.stale,
    ).toBe(true)
  })

  it('falls back to the exchange rate alone when no search answer stands behind the figure', () => {
    expect(moneyRowSource({ currency: 'uah', priced: true, rate, search: undefined })).toEqual({
      asOf: rate.asOf,
      attribution: [gecko],
      stale: false,
    })
    expect(moneyRowSource({ currency: 'usd', priced: true, rate: null, search: undefined })).toBeNull()
  })
})
