import { describe, expect, it, jest } from '@jest/globals'

import type { EdgeAnswer } from '@/features/market/data-access/market-edge'
import { fiatEstimateQuery } from '@/features/pay/data-access/use-fiat-estimate'
import type { PayCurrency } from '@/features/pay/util/pay-request'

// babel-jest hoists this mock above the imports.
jest.mock('expo-constants', () => ({
  __esModule: true,
  default: { expoConfig: { extra: { edgeUrl: 'https://edge.test', identityUri: 'https://lunko.app' } } },
}))

// Every asset a request or a receipt can carry gets its «≈ ₴» line: SOL, USDC and SKR.
describe('fiat estimate', () => {
  it.each<[PayCurrency, string]>([
    ['SOL', 'solana'],
    ['USDC', 'usd-coin'],
    ['SKR', 'seeker'],
  ])('asks for %s by its CoinGecko id', (currency, coinId) => {
    const query = fiatEstimateQuery(currency, '10')
    expect(query.enabled).toBe(true)
    expect(query.queryKey).toEqual(['fiat-estimate', coinId])
  })

  it('turns an SKR price into hryvnias for the amount', () => {
    const answer: EdgeAnswer = {
      asOf: '2026-12-10T11:39:01.930Z',
      attribution: [],
      data: { seeker: { uah: 0.380085 } },
    }
    expect(fiatEstimateQuery('SKR', '100').select(answer)?.uah).toBeCloseTo(38.0085, 6)
  })
})
