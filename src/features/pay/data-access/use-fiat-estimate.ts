import { useQuery } from '@tanstack/react-query'

import {
  type Attribution,
  type EdgeAnswer,
  getEdge,
  numberOf,
  objectOf,
} from '@/features/market/data-access/market-edge'
import type { PayCurrency } from '@/features/pay/util/pay-request'

// «≈ ₴» beside a request or a receipt: computed when the person looks, from Lunko Edge, never
// stored in a message or a receipt (A-10). Assets are CoinGecko coin ids, never tickers.
const COIN_IDS: Partial<Record<PayCurrency, string>> = { SKR: 'seeker', SOL: 'solana', USDC: 'usd-coin' }

export interface FiatEstimate {
  /** The amount in hryvnias, approximate. */
  uah: number
  asOf: string
  attribution: Attribution[]
}

export function fiatEstimateFrom(answer: EdgeAnswer, coinId: string, amount: number): FiatEstimate | null {
  const price = numberOf(objectOf(objectOf(answer.data)[coinId]).uah)
  if (price === null || !Number.isFinite(amount)) return null
  return { asOf: answer.asOf, attribution: answer.attribution ?? [], uah: price * amount }
}

/** "≈ ₴205.40"; whole hryvnias from 1,000 up. */
export function formatUah(value: number): string {
  const digits = value >= 1000 ? 0 : 2
  const [whole = '0', fraction] = value.toFixed(digits).split('.')
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',')
  return `≈ ₴${fraction ? `${grouped}.${fraction}` : grouped}`
}

/** The query behind «≈ ₴»: the asset's price by its CoinGecko id, from Lunko Edge. */
export function fiatEstimateQuery(currency: PayCurrency, amount: string) {
  const coinId = COIN_IDS[currency]
  return {
    enabled: coinId !== undefined,
    queryFn: () => getEdge(`/market/price?ids=${coinId}&vs=uah`),
    queryKey: ['fiat-estimate', coinId],
    select: (answer: EdgeAnswer) => fiatEstimateFrom(answer, coinId as string, Number(amount)),
    staleTime: 60_000,
  }
}

export function useFiatEstimate(currency: PayCurrency, amount: string) {
  return useQuery(fiatEstimateQuery(currency, amount))
}
