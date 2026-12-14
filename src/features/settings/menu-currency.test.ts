import { beforeEach, describe, expect, it, jest } from '@jest/globals'
import { existsSync, readdirSync, readFileSync, statSync } from 'fs'
import { join, relative } from 'path'

// Menu › Currency: the phone's country picks the currency until the person does, the pick stays after a
// restart, and every «≈» — the request and the receipt, the payment check, My money, the chart and the swap — is
// written in it. Modules load inside each test, so each says on its own what is missing.

/** The phone's storage: it outlives a restart, so it lives outside the modules jest starts again. */
const mockDisk = new Map<string, Map<string, string>>()
/** What the screens asked Lunko Edge for, and the queries they made. */
const mockPaths: string[] = []
const mockQueries: { queryFn?: () => unknown; queryKey: unknown[] }[] = []

jest.mock('react-native-mmkv', () => ({
  createMMKV: ({ id }: { id: string }) => {
    const store = mockDisk.get(id) ?? new Map<string, string>()
    mockDisk.set(id, store)
    return {
      getString: (key: string) => store.get(key),
      set: (key: string, value: string) => void store.set(key, value),
    }
  },
}))
// nanostores ships as ES modules jest does not load; a store here is a value with get and set.
jest.mock('nanostores', () => ({
  atom: (initial: unknown) => {
    let value = initial
    return {
      get: () => value,
      set: (next: unknown) => {
        value = next
      },
    }
  },
}))
jest.mock('@nanostores/react', () => ({ useStore: (store: { get: () => unknown }) => store.get() }))
jest.mock('expo-constants', () => ({
  __esModule: true,
  default: { expoConfig: { extra: { edgeUrl: 'https://edge.test', identityUri: 'https://lunko.app' } } },
}))
jest.mock('@/features/market/data-access/market-edge', () => ({
  ...jest.requireActual<object>('@/features/market/data-access/market-edge'),
  getEdge: async (path: string) => {
    mockPaths.push(path)
    return { asOf: '2026-12-11T10:00:00.000Z', attribution: [], data: {} }
  },
}))
// A hook's query as it is asked: the key and the call to Edge, without React.
jest.mock('@tanstack/react-query', () => ({
  useQueries: ({ queries }: { queries: unknown[] }) => queries.map(() => ({ data: undefined, error: null })),
  useQuery: (options: { queryFn?: () => unknown; queryKey: unknown[] }) => {
    mockQueries.push(options)
    return { data: undefined }
  },
}))

type StoreModule = typeof import('@/i18n/currency-store')

/** A fresh start of the app on a phone set to `locale`: the store reads the same storage again. */
function start(locale: string): StoreModule {
  jest.resetModules()
  const phone = jest
    .spyOn(Intl, 'DateTimeFormat')
    .mockImplementation((() => ({ resolvedOptions: () => ({ locale }) })) as unknown as typeof Intl.DateTimeFormat)
  try {
    const store = jest.requireActual<StoreModule>('@/i18n/currency-store')
    store.$currency.get()
    return store
  } finally {
    phone.mockRestore()
  }
}

const SRC = join(__dirname, '..', '..')
const source = (path: string) => {
  const file = join(SRC, path)
  return existsSync(file) ? readFileSync(file, 'utf8') : ''
}

beforeEach(() => {
  mockDisk.clear()
  mockPaths.length = 0
  mockQueries.length = 0
})

describe('the currency in Menu', () => {
  it("starts in the currency of the phone's country", () => {
    expect(start('uk-UA').$currency.get()).toBe('uah')
    expect(start('en-US').$currency.get()).toBe('usd')
    expect(start('de-DE').$currency.get()).toBe('eur')
    expect(start('en-UA').$currency.get()).toBe('uah')
    expect(start('es-AR').$currency.get()).toBe('usd')
  })

  it('keeps the pick after a restart, whatever the country says', () => {
    start('uk-UA').chooseCurrency('usd')

    expect(start('uk-UA').$currency.get()).toBe('usd')
    expect(mockDisk.get('lunko-currency')?.get('currency')).toBe('usd')
  })

  it('changes nothing for a code outside the list', () => {
    const store = start('uk-UA')
    store.chooseCurrency('rub')
    expect(store.$currency.get()).toBe('uah')
    expect(mockDisk.get('lunko-currency')?.has('currency')).toBe(false)
  })

  it('has a row under «Language» that opens the list, the same list as the languages', () => {
    const entry = source('features/settings/settings-feature-entry.tsx')
    const language = entry.indexOf("router.push('/settings/language')")
    const currency = entry.indexOf("router.push('/settings/currency')")
    expect(language).toBeGreaterThan(0)
    expect(currency).toBeGreaterThan(language)
    expect(entry).toContain('subtitle={fiatLabel(currency)}')
    expect(entry).toContain('title={copy.currency}')
    const screen = source('features/settings/settings-feature-currency.tsx')
    expect(screen).toContain('<ChoiceList choices={CHOICES} onSelect={chooseCurrency} selected={currency} />')
    expect(source('features/account/ui/account-ui-language-list.tsx')).toContain('<ChoiceList')
    expect(source('app/settings/_layout.tsx')).toContain('<Stack.Screen name="currency"')
  })
})

describe('every «≈» takes the chosen currency', () => {
  it('a request, a receipt and the payment check ask Edge in it', async () => {
    start('uk-UA').chooseCurrency('eur')
    const pay = jest.requireActual<typeof import('@/features/pay/data-access/use-fiat-estimate')>(
      '@/features/pay/data-access/use-fiat-estimate',
    )
    const { approxFiat } = jest.requireActual<typeof import('@/i18n/currency')>('@/i18n/currency')

    pay.useFiatEstimate('SOL', '2')
    const query = mockQueries[0]
    expect(query?.queryKey).toEqual(['coin-prices', 'eur'])
    await query?.queryFn?.()
    expect(mockPaths).toEqual(['/market/price?ids=seeker,solana,usd-coin&vs=eur,usd'])

    const estimate = pay
      .fiatEstimateQuery('SOL', '2', 'eur')
      .select({ asOf: '2026-12-11T10:00:00.000Z', attribution: [], data: { solana: { eur: 120, uah: 5900 } } })
    expect(estimate && approxFiat(estimate.value, estimate.currency, 'en')).toBe('≈ €240.00')

    expect(source('features/pay/ui/pay-ui-parts.tsx')).toContain(
      'approxFiat(fiat.data.value, fiat.data.currency, lang)',
    )
    for (const screen of ['pay-ui-receipt.tsx', 'pay-ui-send-sheet.tsx', 'pay-ui-verified-request.tsx']) {
      expect(source(`features/pay/ui/${screen}`)).toContain('<PayUiFiatLine')
    }
  })

  it('My money: SOL and every token, through the dollar in it', async () => {
    start('uk-UA').chooseCurrency('pln')
    const tokens = jest.requireActual<typeof import('@/features/wallet/data-access/use-token-estimate')>(
      '@/features/wallet/data-access/use-token-estimate',
    )

    tokens.useHoldingPrices([{ decimals: 6, mint: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', units: 1n }], true)
    const rate = mockQueries.find((query) => query.queryKey[0] === 'coin-prices')
    expect(rate?.queryKey).toEqual(['coin-prices', 'pln'])
    await rate?.queryFn?.()
    expect(mockPaths).toEqual(['/market/price?ids=seeker,solana,usd-coin&vs=pln,usd'])

    const funds = source('features/wallet/ui/money-ui-funds.tsx')
    expect(funds).toContain('const currency = useCurrency()')
    expect(funds).toContain("fiatEstimateQuery('SOL', solAmount(lamports ?? 0n), currency)")
    expect(funds).toContain('approxFiat(sol.value, sol.currency, lang)')
    expect(source('features/wallet/ui/money-ui-holdings.tsx')).toContain(
      'approxFiat(estimate.value, estimate.currency, lang)',
    )
  })

  it('the chart: under the dollar price, none in dollars and none under the smallest coin', () => {
    const { fiatPriceLine } = jest.requireActual<typeof import('@/features/market/data-access/use-usd-rate')>(
      '@/features/market/data-access/use-usd-rate',
    )
    const euro = { asOf: '2026-12-11T10:00:00.000Z', attribution: [], perUsd: 0.95 }
    expect(fiatPriceLine(61.12, euro, 'eur', 'en')).toBe('≈ €58.06')
    expect(fiatPriceLine(61.12, euro, 'usd', 'en')).toBeNull()
    expect(fiatPriceLine(0.004, euro, 'eur', 'en')).toBeNull()
    const asset = source('features/market/market-feature-asset.tsx')
    expect(asset.match(/fiatPriceLine\(/g)).toHaveLength(2)
    expect(asset.match(/useCurrency\(\)/g)).toHaveLength(2)
  })

  it('the swap: the amount paid and the amount got', () => {
    const { fiatFromUsd } = jest.requireActual<typeof import('@/features/market/data-access/use-usd-rate')>(
      '@/features/market/data-access/use-usd-rate',
    )
    const hryvnia = { asOf: '2026-12-11T09:59:00.000Z', attribution: [], perUsd: 41.5 }
    const price = { asOf: '2026-12-11T10:00:00.000Z', attribution: [] }
    expect(fiatFromUsd(75.6, price, hryvnia, 'uah')).toEqual({
      asOf: hryvnia.asOf,
      attribution: [],
      currency: 'uah',
      value: 75.6 * 41.5,
    })
    const screen = source('features/swap/swap-feature-screen.tsx')
    expect(screen).toContain('const rate = useUsdRate(currency)')
    // In dollars a stablecoin's line would repeat its amount: none, even from a price kept from another currency.
    expect(screen).toContain('const toUsd = toPriced ? toPrice : null')
    expect(screen).toContain("const toPriced = currency !== 'usd' || !isDollarStable(toMint)")
    expect(screen).toContain('fiat={fiatLine(units, from?.decimals, fromUsd, rate, currency)}')
    expect(screen).toContain('<GetFiat amount={fiatLine(order.outAmount, to.decimals, toUsd, rate, currency)} />')
    expect(source('features/swap/ui/swap-ui-shares.tsx')).toContain('approxFiat(amount.value, amount.currency, lang)')
  })

  it('no screen writes «₴» or asks Edge for hryvnias on its own', () => {
    // The list of currencies holds the sign; translation keeps any sign people type in a message as it is.
    const allowed = new Set(['i18n/currency.ts', 'features/chats/util/translation-pieces.ts'])
    const files: string[] = []
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const path = join(dir, name)
        if (statSync(path).isDirectory()) walk(path)
        else if (/\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name)) files.push(path)
      }
    }
    walk(SRC)
    const hard = files
      .map((file) => relative(SRC, file).replace(/\\/g, '/'))
      .filter((path) => !allowed.has(path) && !path.startsWith('i18n/catalogs/'))
      .filter((path) => /₴|vs=uah/.test(readFileSync(join(SRC, path), 'utf8')))
    expect(hard).toEqual([])
  })
})
