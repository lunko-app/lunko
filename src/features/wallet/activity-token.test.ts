import { describe, expect, it, jest } from '@jest/globals'

import type { EdgeAnswer } from '@/features/market/data-access/market-edge'
import { activitySymbolFrom } from '@/features/wallet/data-access/use-activity-token'

// Activity names a token the way "My money" does — priced by Lunko Edge, no bait in its name — and never
// a token that takes the name of one LUNKO knows by address.

// babel-jest hoists these mocks above the imports.
jest.mock('@/features/cluster/data-access/cluster-provider', () => ({ useAppCluster: () => ({}) }))
jest.mock('@/features/account/data-access/account-store', () => ({ useReaderLanguage: () => 'en' }))
jest.mock('@nanostores/react', () => ({ useStore: (store: { get: () => unknown }) => store.get() }))
jest.mock('nanostores', () => ({ atom: (value: unknown) => ({ get: () => value, set: () => undefined }) }))
jest.mock('react-native-mmkv', () => ({ createMMKV: () => ({ getString: () => undefined, set: () => undefined }) }))
jest.mock('expo-constants', () => ({
  __esModule: true,
  default: { expoConfig: { extra: { edgeUrl: 'https://edge.test', identityUri: 'https://lunko.app' } } },
}))

const NVDAX = 'Xsc9qvGR1efVDFGLrVsmkzv3qi45LTBjeUKSPmx9qEh'
const USDT = 'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB'
const BONK = 'Bonk111111111111111111111111111111111111111'
const FAKE = 'Fake111111111111111111111111111111111111111'

function answer(attributes: Record<string, unknown>): EdgeAnswer {
  return { asOf: '2026-12-16T10:00:00.000Z', attribution: [], data: { data: { attributes } } }
}

describe('activitySymbolFrom', () => {
  it('names a bought stock and a priced token by the symbol "My money" shows', () => {
    const stock = answer({ decimals: 8, name: 'NVIDIA xStock', price_usd: '180.5', symbol: 'NVDAx' })
    expect(activitySymbolFrom(stock, NVDAX)).toBe('NVDAx')
    const coin = answer({ decimals: 5, name: 'Bonk', price_usd: '0.00002', symbol: 'Bonk' })
    expect(activitySymbolFrom(coin, BONK)).toBe('BONK')
  })

  it('names nothing Edge does not price or whose name is bait', () => {
    expect(activitySymbolFrom(answer({ decimals: 6, name: 'Zero', price_usd: '0', symbol: 'ZERO' }), FAKE)).toBeNull()
    expect(activitySymbolFrom(answer({ decimals: 6, name: 'Zero', price_usd: null, symbol: 'ZERO' }), FAKE)).toBeNull()
    const bait = answer({ decimals: 6, name: 'Claim at solgift.io', price_usd: '1', symbol: 'GIFT' })
    expect(activitySymbolFrom(bait, FAKE)).toBeNull()
  })

  it('never names an impostor of a token LUNKO knows by address', () => {
    expect(
      activitySymbolFrom(answer({ decimals: 6, name: 'USD Coin', price_usd: '1', symbol: 'USDC' }), FAKE),
    ).toBeNull()
    expect(
      activitySymbolFrom(answer({ decimals: 9, name: 'Solana', price_usd: '150', symbol: 'SOL' }), FAKE),
    ).toBeNull()
    expect(
      activitySymbolFrom(answer({ decimals: 6, name: 'Seeker', price_usd: '0.02', symbol: 's.k.r' }), FAKE),
    ).toBeNull()
    // The real one keeps its name.
    expect(activitySymbolFrom(answer({ decimals: 6, name: 'Tether', price_usd: '1', symbol: 'USDT' }), USDT)).toBe(
      'USDT',
    )
  })

  it('names no token whose answer carries no symbol', () => {
    expect(activitySymbolFrom(answer({ decimals: 6, name: 'Nameless', price_usd: '1' }), FAKE)).toBeNull()
  })
})
