import { describe, expect, it, jest } from '@jest/globals'

import type { EdgeAnswer } from '@/features/market/data-access/market-edge'
import { fiatEstimateQuery } from '@/features/pay/data-access/use-fiat-estimate'
import type { PayCurrency } from '@/features/pay/util/pay-request'

// The currency store keeps the person's pick on the phone; jest cannot load its stores, so it reads the phone's country.
jest.mock('@nanostores/react', () => ({ useStore: (store: { get: () => unknown }) => store.get() }))
jest.mock('nanostores', () => ({ atom: (value: unknown) => ({ get: () => value, set: () => undefined }) }))
jest.mock('react-native-mmkv', () => ({ createMMKV: () => ({ getString: () => undefined, set: () => undefined }) }))
// babel-jest hoists this mock above the imports.
jest.mock('expo-constants', () => ({
  __esModule: true,
  default: { expoConfig: { extra: { edgeUrl: 'https://edge.test', identityUri: 'https://lunko.app' } } },
}))

// Every asset a request or a receipt can carry gets its «≈» line in the person's currency: SOL, USDC and SKR.
describe('fiat estimate', () => {
  it.each<[PayCurrency, string]>([
    ['SOL', 'solana'],
    ['USDC', 'usd-coin'],
    ['SKR', 'seeker'],
  ])('reads %s by its CoinGecko id from the one request of coin prices', (currency, coinId) => {
    const query = fiatEstimateQuery(currency, '10', 'uah')
    expect(query.enabled).toBe(true)
    expect(query.queryKey).toEqual(['coin-prices', 'uah'])
    const answer: EdgeAnswer = { asOf: '2026-12-10T11:39:01.930Z', attribution: [], data: { [coinId]: { uah: 2 } } }
    expect(query.select(answer)?.value).toBe(20)
  })

  it('asks once for every coin and the dollar, so the rate and each «≈» share the answer', () => {
    expect(fiatEstimateQuery('SOL', '1', 'uah').queryKey).toEqual(fiatEstimateQuery('SKR', '5', 'uah').queryKey)
    expect(fiatEstimateQuery('SOL', '1', 'usd').queryKey).toEqual(['coin-prices', 'usd'])
  })

  it("turns an SKR price into the person's currency for the amount", () => {
    const answer: EdgeAnswer = {
      asOf: '2026-12-10T11:39:01.930Z',
      attribution: [],
      data: { seeker: { eur: 0.0087, uah: 0.380085 } },
    }
    expect(fiatEstimateQuery('SKR', '100', 'uah').select(answer)?.value).toBeCloseTo(38.0085, 6)
    const euros = fiatEstimateQuery('SKR', '100', 'eur').select(answer)
    expect(euros?.currency).toBe('eur')
    expect(euros?.value).toBeCloseTo(0.87, 6)
  })
})
