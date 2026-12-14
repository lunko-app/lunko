import { useQuery } from '@tanstack/react-query'

import { coinPricesQuery } from '@/features/market/data-access/coin-prices'
import { type EdgeAnswer, numberOf, objectOf } from '@/features/market/data-access/market-edge'
import type { FiatAmount } from '@/features/market/data-access/use-usd-rate'
import type { PayCurrency } from '@/features/pay/util/pay-request'
import type { FiatCurrency } from '@/i18n/currency'
import { useCurrency } from '@/i18n/currency-store'

// «≈» beside a request or a receipt, in the person's currency: computed when the person looks,
// from Lunko Edge, never stored in a message or a receipt. Assets are CoinGecko coin ids, never tickers.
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

/**
 * The query behind «≈»: the asset's price in the person's currency by its CoinGecko id, from Lunko Edge,
 * read from the coin prices every «≈» shares.
 */
export function fiatEstimateQuery(currency: PayCurrency, amount: string, fiat: FiatCurrency) {
  const coinId = COIN_IDS[currency]
  return {
    ...coinPricesQuery(fiat),
    enabled: coinId !== undefined,
    select: (answer: EdgeAnswer) => fiatEstimateFrom(answer, coinId as string, Number(amount), fiat),
  }
}

export function useFiatEstimate(currency: PayCurrency, amount: string) {
  return useQuery(fiatEstimateQuery(currency, amount, useCurrency()))
}
