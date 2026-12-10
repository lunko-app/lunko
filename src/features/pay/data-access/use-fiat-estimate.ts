import { useQuery } from '@tanstack/react-query'

import { type EdgeAnswer, getEdge, numberOf, objectOf } from '@/features/market/data-access/market-edge'
import type { FiatAmount } from '@/features/market/data-access/use-usd-rate'
import type { PayCurrency } from '@/features/pay/util/pay-request'
import type { FiatCurrency } from '@/i18n/currency'
import { useCurrency } from '@/i18n/currency-store'

// «≈» beside a request or a receipt, in the person's currency (C-139): computed when the person looks,
// from Lunko Edge, never stored in a message or a receipt (A-10). Assets are CoinGecko coin ids, never tickers.
const COIN_IDS: Partial<Record<PayCurrency, string>> = { SKR: 'seeker', SOL: 'solana', USDC: 'usd-coin' }

export type FiatEstimate = FiatAmount

export function fiatEstimateFrom(
  answer: EdgeAnswer,
  coinId: string,
  amount: number,
  fiat: FiatCurrency,
): FiatEstimate | null {
  const price = numberOf(objectOf(objectOf(answer.data)[coinId])[fiat])
  if (price === null || !Number.isFinite(amount)) return null
  return { asOf: answer.asOf, attribution: answer.attribution ?? [], currency: fiat, value: price * amount }
}

/** The query behind «≈»: the asset's price in the person's currency by its CoinGecko id, from Lunko Edge. */
export function fiatEstimateQuery(currency: PayCurrency, amount: string, fiat: FiatCurrency) {
  const coinId = COIN_IDS[currency]
  return {
    enabled: coinId !== undefined,
    queryFn: () => getEdge(`/market/price?ids=${coinId}&vs=${fiat}`),
    queryKey: ['fiat-estimate', coinId, fiat],
    select: (answer: EdgeAnswer) => fiatEstimateFrom(answer, coinId as string, Number(amount), fiat),
    staleTime: 60_000,
  }
}

export function useFiatEstimate(currency: PayCurrency, amount: string) {
  return useQuery(fiatEstimateQuery(currency, amount, useCurrency()))
}
