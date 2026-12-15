import { afterAll, beforeAll, beforeEach, describe, expect, it, jest } from '@jest/globals'
import type { ReactElement, ReactNode } from 'react'
import type { StyleProp, ViewStyle } from 'react-native'

import type { BuildFlags } from '@/core/build-flags'
import type { MarketItem } from '@/features/market/data-access/market-screen'
import { MarketFeatureAsset } from '@/features/market/market-feature-asset'
import { MARKET_SCREEN_COPY } from '@/features/market/market-screen-copy'
import { MarketSelection, selectionKey } from '@/features/market/ui/market-selection'
import { MarketUiRow } from '@/features/market/ui/market-ui-parts'
import { SAVED_COPY } from '@/features/saved/saved-copy'
import { SavedWorkspace } from '@/features/saved/ui/saved-workspace'
import { DEFAULT_LOOK_CHOICE, paletteFor } from '@/ui/look'

// The phone's own screens share code with the computer's window. These tests draw that shared code the
// way a phone does (Android, no provider of the computer's), so a change made for the computer cannot
// quietly change what a phone shows: the market row as in 1.1.1, Buy and Sell on an asset, and Saved's
// export and photo buttons.

// React Native's views as tags with every prop written out in full, so the markup shows exactly what a
// view was given. A Pressable's style callback gets `{ pressed: false }`, which is what React Native's
// Pressable passes when nothing touches it (no `hovered`: a phone has no pointer).
function mockHost(name: string) {
  const { createElement } = jest.requireActual<typeof import('react')>('react')
  const { StyleSheet } = jest.requireActual<typeof import('react-native')>('react-native')
  return function Host({
    children,
    style,
    ...props
  }: { children?: ReactNode; style?: StyleProp<ViewStyle> | ((state: object) => StyleProp<ViewStyle>) } & Record<
    string,
    unknown
  >) {
    const written: Record<string, string> = {}
    for (const [key, value] of Object.entries(props)) {
      if (value === undefined || typeof value === 'function') continue
      written[key] = typeof value === 'object' ? JSON.stringify(value) : String(value)
    }
    const resolved = typeof style === 'function' ? style({ pressed: false }) : style
    if (resolved) written['data-style'] = JSON.stringify(StyleSheet.flatten(resolved))
    return createElement(name, written, typeof children === 'function' ? null : children)
  }
}

function mockStub(name: string) {
  const { createElement } = jest.requireActual<typeof import('react')>('react')
  return function Stub({ children }: { children?: ReactNode }) {
    return createElement(name, null, children)
  }
}

jest.mock('react-native', () => {
  const native = jest.requireActual<typeof import('react-native')>('react-native')
  const platform = {
    ...native.Platform,
    OS: 'android',
    select: (options: Record<string, unknown>) => options.android ?? options.native ?? options.default,
  }
  const hosts = new Map<PropertyKey, unknown>([
    ['ActivityIndicator', mockHost('ActivityIndicator')],
    ['Image', mockHost('Image')],
    ['Platform', platform],
    ['Pressable', mockHost('Pressable')],
    ['ScrollView', mockHost('ScrollView')],
    ['Text', mockHost('Text')],
    ['TextInput', mockHost('TextInput')],
    ['View', mockHost('View')],
  ])
  return new Proxy(native, { get: (target, key) => (hosts.has(key) ? hosts.get(key) : Reflect.get(target, key)) })
})
jest.mock('react-native-reanimated', () => {
  const transition = {
    damping: () => transition,
    mass: () => transition,
    springify: () => transition,
    stiffness: () => transition,
  }
  return {
    __esModule: true,
    // An animated component is the component itself, as it stands before any motion.
    default: { createAnimatedComponent: (component: unknown) => component, View: mockHost('View') },
    Easing: { bezier: () => (value: number) => value, out: (fn: unknown) => fn },
    LinearTransition: transition,
    useAnimatedStyle: (style: () => object) => style(),
    useSharedValue: (value: number) => ({ value }),
    withSpring: (value: number) => value,
    withTiming: (value: number) => value,
  }
})
jest.mock('expo-router', () => ({
  useFocusEffect: () => undefined,
  useLocalSearchParams: () => mockParams,
  useRouter: () => ({ back: () => undefined, push: () => undefined }),
}))
jest.mock('@/i18n/language', () => ({ useCopy: (copy: { en: unknown }) => copy.en, useUiLanguage: () => 'en' }))
jest.mock('@/i18n/currency-store', () => ({ useCurrency: () => 'USD' }))
// Token logos go through Edge: the address only, never a call.
jest.mock('@/core/config', () => ({ EDGE_URL: 'https://edge.test', MARKET_EDGE_URL: 'https://edge.test' }))
// The look's saved choice lives in stores jest cannot load; the palette and the tokens stay real.
jest.mock('@nanostores/react', () => ({ useStore: (store: { get: () => unknown }) => store.get() }))
jest.mock('nanostores', () => ({ atom: (value: unknown) => ({ get: () => value, set: () => undefined }) }))
jest.mock('react-native-mmkv', () => ({ createMMKV: () => ({ getString: () => undefined, set: () => undefined }) }))
jest.mock('uniwind', () => ({ Uniwind: { setTheme: () => undefined } }))
// The build's flags decide the device's role; each test says which build it is.
jest.mock('@/core/build-flags', () => ({
  get BUILD_FLAGS() {
    // Modules read it as they load, before any test has said: a phone then too.
    return (
      mockFlags ?? { community: false, desktop: false, deviceTools: false, flavor: 'seeker', pq: false, safe: false }
    )
  },
}))
jest.mock('@/features/my-lunko/data-access/features-store', () => ({
  useFeatures: () => ({ helper: true, lens: false, money: true, swap: true, translate: false }),
}))
// The asset's answer from Lunko Edge, as it arrives.
jest.mock('@/features/market/data-access/market-screen', () => ({ useCoinPage: () => mockCoin }))
jest.mock('@/features/market/data-access/token-card', () => ({ useTokenCard: () => ({ data: undefined }) }))
jest.mock('@/features/market/data-access/use-usd-rate', () => ({ fiatPriceLine: () => null, useUsdRate: () => null }))
jest.mock('@/features/saved/data-access/saved-store', () => ({
  addSavedFolder: () => undefined,
  exportSavedAsMarkdown: () => '',
  filterSavedItems: (items: unknown[]) => items,
  pickAndSavePhoto: () => undefined,
  removeSavedItem: () => undefined,
  savedAssetDeltaPercent: () => null,
  saveTextEntry: () => undefined,
  SavedUnavailable: class SavedUnavailable extends Error {},
  useSavedVault: () => mockVault,
}))
// Parts with their own tests, or that need a phone to draw: here they only have to be there.
jest.mock('@/features/market/ui/market-ui-price-chart', () => ({ MarketUiPriceChart: mockStub('PriceChart') }))
jest.mock('@/features/chats/ui/chat-ui-living-card', () => ({ ChatUiLivingCard: mockStub('LivingCard') }))
jest.mock('@/features/market/ui/stock-as-money-card', () => ({ StockAsMoneyCard: mockStub('StockAsMoney') }))
jest.mock('@/features/saved/ui/save-asset-sheet', () => ({ SaveAssetSheet: () => null }))
jest.mock('@/ui/icon', () => ({ Icon: mockStub('Icon') }))
jest.mock('@/ui/sheet', () => ({ InfoButton: mockStub('InfoButton'), Sheet: () => null }))
// The computer's root brings its style sheets, which only the web build reads.
jest.mock('@/global.css', () => ({}))
jest.mock('@/desktop/desktop.css', () => ({}))
jest.mock('@/ui/surface', () => {
  const { createElement } = jest.requireActual<typeof import('react')>('react')
  return {
    Card: mockStub('Card'),
    Screen: ({ children, header }: { children?: ReactNode; header?: ReactNode }) =>
      createElement('Screen', null, header, children),
    SectionTitle: mockStub('SectionTitle'),
    Well: mockStub('Well'),
  }
})

const PHONE: BuildFlags = Object.freeze({
  community: false,
  desktop: false,
  deviceTools: false,
  flavor: 'seeker',
  pq: false,
  safe: false,
})
const COMPUTER: BuildFlags = Object.freeze({ ...PHONE, desktop: true, flavor: 'desktop' })
const WRAPPED_SOL = 'So11111111111111111111111111111111111111112'

let mockFlags: BuildFlags = PHONE
const mockParams = { id: 'wrapped-solana', kind: 'coin', mint: WRAPPED_SOL, name: 'Wrapped SOL', symbol: 'WSOL' }
const mockCoin = {
  data: {
    asOf: '2026-12-14T02:43:00.000Z',
    attribution: [],
    data: {
      change: { '1h': null, '24h': 0.4, '7d': null, '30d': null, '1y': null },
      description: null,
      fdv: null,
      high24h: null,
      homepage: null,
      id: 'wrapped-solana',
      image: null,
      low24h: null,
      marketCap: null,
      mint: WRAPPED_SOL,
      name: 'Wrapped SOL',
      priceUsd: 57.81,
      rank: null,
      supply: { circulating: null, max: null, total: null },
      symbol: 'WSOL',
      volume24h: null,
    },
    stale: false,
  },
  isError: false,
  refetch: () => undefined,
}
const mockVault = {
  failed: false,
  folders: [],
  items: [
    {
      body: 'Look at NVDAx before the meeting.',
      createdAtMs: 1_765_680_000_000,
      folderId: null,
      id: 'note-1',
      kind: 'note',
      title: 'Before the meeting',
      updatedAtMs: 1_765_680_000_000,
    },
  ],
  loaded: true,
}

// react-dom ships no types here; only its markup matters.
const { renderToStaticMarkup } = jest.requireActual<{ renderToStaticMarkup: (element: ReactElement) => string }>(
  'react-dom/server',
)

// react-dom draws React Native's views as tags it does not know and warns about their props; those
// warnings say nothing about the phone, so they stay out of the log. Any other error still shows.
const DOM_ONLY =
  /React does not recognize the|for a non-boolean attribute|is using incorrect casing|unrecognized in this browser|for the boolean attribute/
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
beforeEach(() => {
  mockFlags = PHONE
})

const NVIDIA: MarketItem = {
  change24h: 0.5,
  id: 'Xsc9qvGR1efVDFGLrVsmkzv3qi45LTBjeUKSPmx9qEh',
  image: null,
  kind: 'stock',
  marketCap: null,
  mint: 'Xsc9qvGR1efVDFGLrVsmkzv3qi45LTBjeUKSPmx9qEh',
  name: 'NVIDIA xStock',
  price: 128.59,
  rank: null,
  stock: { provider: 'xStocks', ticker: 'NVDA' },
  symbol: 'NVDAx',
  volume24h: null,
}

/** The row's own Pressable: the first one in its markup, with what it was given. */
function rowPressable(markup: string): { names: string[]; style: Record<string, unknown> } {
  const tag = /<Pressable ([^>]*)>/.exec(markup)?.[1] ?? ''
  const attributes = [...tag.matchAll(/([\w-]+)="([^"]*)"/g)]
  const style = attributes.find(([, name]) => name === 'data-style')?.[2] ?? '{}'
  return {
    names: attributes.map(([, name]) => name).sort(),
    style: JSON.parse(style.replaceAll('&quot;', '"')) as Record<string, unknown>,
  }
}

describe('what a phone shows of the code it shares with the computer', () => {
  it('draws a market row as in 1.1.1: its label and price from the list, no chosen state, no tint', () => {
    const markup = renderToStaticMarkup(<MarketUiRow item={NVIDIA} onPress={() => undefined} />)
    const row = rowPressable(markup)
    // 1.1.1 gave the row a label, a role, a press handler and a style callback; nothing more.
    expect(row.names).toEqual(['accessibilityLabel', 'accessibilityRole', 'data-style'])
    expect(markup).toContain('accessibilityLabel="NVIDIA xStock, NVDA, $128.59"')
    expect(markup).not.toMatch(/aria-|accessibilityState/)
    expect(row.style.backgroundColor).toBeUndefined()
    expect(markup).toContain('>$128.59<')
  })

  it('marks the row beside its asset only where a computer provides one (the check above can fail)', () => {
    const markup = renderToStaticMarkup(
      <MarketSelection.Provider value={selectionKey(NVIDIA.kind, NVIDIA.id)}>
        <MarketUiRow item={NVIDIA} onPress={() => undefined} />
      </MarketSelection.Provider>,
    )
    const row = rowPressable(markup)
    expect(row.names).toContain('aria-pressed')
    expect(row.style.backgroundColor).toBe(paletteFor('daylight', DEFAULT_LOOK_CHOICE.theme).accentTint)
  })

  it('offers Buy and Sell on an asset, with the back button, under the phone role', () => {
    const markup = renderToStaticMarkup(<MarketFeatureAsset />)
    expect(markup).toContain(`>${MARKET_SCREEN_COPY.en.buy}<`)
    expect(markup).toContain(`>${MARKET_SCREEN_COPY.en.sell}<`)
    expect(markup).toContain(`accessibilityLabel="${MARKET_SCREEN_COPY.en.back}"`)
  })

  it('offers neither on a computer, which holds no money key (the check above can fail)', () => {
    mockFlags = COMPUTER
    const markup = renderToStaticMarkup(<MarketFeatureAsset />)
    expect(markup).not.toContain(`>${MARKET_SCREEN_COPY.en.buy}<`)
    expect(markup).not.toContain(`>${MARKET_SCREEN_COPY.en.sell}<`)
    expect(markup).toContain(`>${SAVED_COPY.en.actions.saveCard}<`)
  })

  it("refuses the computer's routes on a phone, so a wrong flag cannot make a half-working build", () => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    expect(() => require('@/desktop/app/_layout')).toThrow(/routes were bundled for a phone/)
  })

  it('keeps Saved as on the phone: the encryption badge, export and the photo button', () => {
    const markup = renderToStaticMarkup(<SavedWorkspace />)
    expect(markup).toContain(`>${SAVED_COPY.en.encryptedBadge}<`)
    expect(markup).toContain(`>${SAVED_COPY.en.actions.exportMd}<`)
    expect(markup).toContain(`>${SAVED_COPY.en.actions.addPhoto}<`)
    expect(markup).toContain('>Before the meeting<')
  })
})
