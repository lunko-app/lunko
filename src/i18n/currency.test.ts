import { describe, expect, it, jest } from '@jest/globals'

// The person's currency (G-12, C-139): the list, the phone's country as the default, and how an estimate reads in
// each interface language. Loaded inside each test, so each says on its own what is missing.

type CurrencyModule = typeof import('@/i18n/currency')
const currency = () => jest.requireActual<CurrencyModule>('@/i18n/currency')

const NBSP = ' '
const NNBSP = ' '

describe('the currencies', () => {
  it('lists the thirteen of Menu, in its order, each as CoinGecko names it and with its sign', () => {
    const { FIAT_CURRENCIES, FIAT_NAME, FIAT_SYMBOL, fiatLabel } = currency()
    expect(FIAT_CURRENCIES.map(fiatLabel)).toEqual([
      '$ USD',
      '€ EUR',
      '₴ UAH',
      '£ GBP',
      'zł PLN',
      '₺ TRY',
      'R$ BRL',
      'Rp IDR',
      '₫ VND',
      'Kč CZK',
      '₹ INR',
      '¥ JPY',
      '₩ KRW',
    ])
    for (const code of FIAT_CURRENCIES) {
      expect(code).toMatch(/^[a-z]{3}$/)
      expect(FIAT_SYMBOL[code]).toBeTruthy()
      expect(FIAT_NAME[code]).toMatch(/^[A-Z]/)
    }
  })
})

describe("the phone's country chooses until the person does", () => {
  it.each([
    ['uk-UA', 'uah'],
    ['ru-UA', 'uah'],
    ['en-UA', 'uah'],
    ['uk_UA', 'uah'],
    ['en-US', 'usd'],
    ['de-DE', 'eur'],
    ['fr-FR', 'eur'],
    ['es-ES', 'eur'],
    ['it-IT', 'eur'],
    ['bg-BG', 'eur'],
    ['de-AT', 'eur'],
    ['et-EE', 'eur'],
    ['lt-LT', 'eur'],
    ['lv-LV', 'eur'],
    ['en-GB', 'gbp'],
    ['pl-PL', 'pln'],
    ['tr-TR', 'try'],
    ['pt-BR', 'brl'],
    ['id-ID', 'idr'],
    ['vi-VN', 'vnd'],
    ['cs-CZ', 'czk'],
    ['hi-IN', 'inr'],
    ['ja-JP', 'jpy'],
    ['ko-KR', 'krw'],
    ['en-CA', 'usd'],
    ['zh-Hans-CN', 'usd'],
    ['sr-Latn-RS', 'usd'],
    ['es-419', 'usd'],
    ['en-US-u-fw-mon', 'usd'],
    ['uk', 'usd'],
    ['', 'usd'],
  ])('%s → %s: the region, never the language', (locale, expected) => {
    const { currencyForRegion, regionOf } = currency()
    expect(currencyForRegion(regionOf(locale))).toBe(expected)
  })
})

describe('an estimate reads as the interface language writes money', () => {
  it.each([
    [205.4, 'uah', 'en', '₴205.40'],
    [205.4, 'uah', 'uk', `205,40${NBSP}₴`],
    [1234.5, 'usd', 'en', '$1,235'],
    [1234.5, 'usd', 'uk', `1${NNBSP}235${NBSP}$`],
    [63.1, 'eur', 'en', '€63.10'],
    [63.1, 'eur', 'de', `63,10${NBSP}€`],
    [12.5, 'pln', 'en', `zł${NBSP}12.50`],
    [12.5, 'pln', 'pl', `12,50${NBSP}zł`],
    [8.2, 'czk', 'en', `Kč${NBSP}8.20`],
    [150000.4, 'idr', 'id', `Rp${NBSP}150.000`],
    [1500.4, 'jpy', 'en', '¥1,500'],
    [12.6, 'jpy', 'en', '¥13'],
    [0.42, 'jpy', 'en', '¥0.42'],
    [0.0042, 'usd', 'en', '$0.0042'],
    [3.5, 'brl', 'pt', `R$${NBSP}3,50`],
    [9.99, 'try', 'tr', '₺9,99'],
  ] as const)('%s %s in %s → %s', (value, code, language, expected) => {
    expect(currency().formatFiat(value, code, language)).toBe(expected)
  })

  it('marks an estimate with "≈", never a sum the person signs', () => {
    expect(currency().approxFiat(205.4, 'uah', 'uk')).toBe(`≈ 205,40${NBSP}₴`)
  })

  it('writes no "0,00" for a sum that is not zero', () => {
    const { fiatDigits } = currency()
    expect(fiatDigits(0.003, 'eur')).toBe('0.003')
    expect(fiatDigits(0, 'eur')).toBe('0')
    expect(fiatDigits(Number.NaN, 'eur')).toBe('0')
  })
})
