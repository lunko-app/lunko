import { afterAll, beforeAll, describe, expect, it, jest } from '@jest/globals'
import type { ReactElement, ReactNode } from 'react'
import type { StyleProp, ViewStyle } from 'react-native'

import type { HoldingPrice } from '@/features/wallet/data-access/use-token-estimate'
import { MoneyUiHoldings } from '@/features/wallet/ui/money-ui-holdings'
import { holdingsFrom, type ParsedTokenAccount } from '@/features/wallet/util/wallet-tokens'
import type { FiatCurrency } from '@/i18n/currency'

// Anyone can send any token to any address, often with a link for a name ("Claim $5000 at …"). In
// "My money" such a token is never named: react-dom draws the list the way it comes on the screen,
// and these tests read that markup for the bait and for the quiet line that counts it.

// React Native's views as plain tags, with their text inside.
function mockHost(name: string) {
  const { createElement } = jest.requireActual<typeof import('react')>('react')
  return function Host({ children }: { children?: ReactNode; style?: StyleProp<ViewStyle> }) {
    return createElement(name, null, children)
  }
}

jest.mock('react-native', () => {
  const native = jest.requireActual<typeof import('react-native')>('react-native')
  const hosts = new Map<PropertyKey, unknown>([
    ['Pressable', mockHost('Pressable')],
    ['Text', mockHost('Text')],
    ['View', mockHost('View')],
  ])
  return new Proxy(native, { get: (target, key) => (hosts.has(key) ? hosts.get(key) : Reflect.get(target, key)) })
})
jest.mock('expo-router', () => ({ useRouter: () => ({ push: () => undefined }) }))
jest.mock('@/i18n/language', () => ({ useCopy: (copy: { uk: unknown }) => copy.uk, useUiLanguage: () => 'uk' }))
// The look's saved choice lives in stores jest cannot load; the palette and the tokens stay real.
jest.mock('@nanostores/react', () => ({ useStore: (store: { get: () => unknown }) => store.get() }))
jest.mock('nanostores', () => ({ atom: (value: unknown) => ({ get: () => value, set: () => undefined }) }))
jest.mock('react-native-mmkv', () => ({ createMMKV: () => ({ getString: () => undefined, set: () => undefined }) }))
jest.mock('uniwind', () => ({ Uniwind: { setTheme: () => undefined } }))
// What Edge says of each token by mint: the bait carries its link in its name and symbol.
jest.mock('@/features/swap/data-access/use-swap-token', () => ({
  useSwapToken: (mint: string) => ({
    data: {
      EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v: { image: null, name: 'USD Coin', symbol: 'USDC' },
      Bait1111111111111111111111111111111111111111: {
        image: 'https://sol-gift.xyz/logo.png',
        name: 'Claim $5000 at sol-gift.xyz',
        symbol: 'sol-gift.xyz',
      },
      XsDoVfqeBukxuZHWhdvWHBhgEHjGNst4MLodqsJHzoB: { image: null, name: 'Tesla xStock', symbol: 'TSLAx' },
    }[mint],
  }),
}))
jest.mock('@/features/market/ui/market-ui-parts', () => ({ MarketUiLogo: () => null }))
// The (i) as its title and the one short answer behind it.
jest.mock('@/ui/sheet', () => {
  const { createElement } = jest.requireActual<typeof import('react')>('react')
  return {
    InfoButton: ({ body, title }: { body: string; title: string }) => createElement('info', null, `${title} | ${body}`),
  }
})

// react-dom ships no types here; only its markup matters.
const { renderToStaticMarkup } = jest.requireActual<{ renderToStaticMarkup: (element: ReactElement) => string }>(
  'react-dom/server',
)

// react-dom draws React Native's views as tags it does not know; those warnings say nothing here.
const DOM_ONLY = /is unrecognized in this browser|is using incorrect casing/
const logError = console.error
beforeAll(() => {
  jest.spyOn(console, 'error').mockImplementation((message?: unknown, ...rest: unknown[]) => {
    if (typeof message === 'string' && DOM_ONLY.test(message)) return
    logError(message, ...rest)
  })
})
afterAll(() => {
  jest.restoreAllMocks()
})

const USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v'
const BAIT = 'Bait1111111111111111111111111111111111111111'
const STOCK = 'XsDoVfqeBukxuZHWhdvWHBhgEHjGNst4MLodqsJHzoB'

function account(mint: string, amount: string, decimals: number): ParsedTokenAccount {
  return { account: { data: { parsed: { info: { mint, tokenAmount: { amount, decimals } } } } } }
}

const HOLDINGS = holdingsFrom([
  account(USDC, '125500000', 6),
  account(BAIT, '5000000000', 6),
  account(STOCK, '15000000', 8),
])

function priced(value: number, currency: FiatCurrency = 'uah'): HoldingPrice {
  return { estimate: { asOf: '2026-12-10T19:47:00.000Z', attribution: [], currency, value }, kind: 'priced' }
}

function drawn(prices: HoldingPrice[]): string {
  return renderToStaticMarkup(<MoneyUiHoldings holdings={HOLDINGS} prices={prices} />)
}

describe('a token nobody asked for in My money', () => {
  it('is never drawn by name, link or picture: one quiet line counts it', () => {
    const markup = drawn([priced(5678), { kind: 'none' }, priced(2343)])
    for (const trace of ['sol-gift', 'Claim', '$5000', BAIT]) expect(markup).not.toContain(trace)
    expect(markup).toContain('USDC')
    expect(markup).toContain('TSLAx')
    expect(markup).toContain('Ще 1 токен без ціни')
    expect(markup).toContain('Їх може надіслати будь-хто. LUNKO не показує їхніх назв.')
  })

  it('draws no count line when every token has a price', () => {
    const markup = drawn([priced(5678), priced(10), priced(2343)])
    expect(markup).toContain('sol-gift.xyz')
    expect(markup).not.toContain('без ціни')
  })

  it("writes each estimate in the person's currency (C-139)", () => {
    const markup = drawn([priced(5678, 'eur'), { kind: 'none' }, priced(2343.4, 'usd')])
    expect(markup).toContain('≈ 5\u202f678\u00a0€')
    expect(markup).toContain('≈ 2\u202f343\u00a0$')
    expect(markup).not.toContain('₴')
  })

  it('draws nothing of a token while its price is still loading', () => {
    const markup = drawn([priced(5678), { kind: 'waiting' }, { kind: 'waiting' }])
    for (const trace of ['sol-gift', 'TSLAx', 'без ціни']) expect(markup).not.toContain(trace)
    expect(markup).toContain('USDC')
  })
})
