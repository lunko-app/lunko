import { getEdge, NoMarketData } from '@/features/market/data-access/market-edge'
import type { FiatCurrency } from '@/i18n/currency'

/** The coins LUNKO prices by their CoinGecko ids: SKR, SOL and USDC (USDC also gives the dollar's rate). */
const COINS = ['seeker', 'solana', 'usd-coin'].join(',')

/**
 * Every «≈» of SOL, USDC and SKR and the dollar's rate in the person's currency, by one request: the
 * coins in that currency and in dollars. The address is the same for everyone with that currency, so
 * Edge's cache answers it too.
 */
export function coinPricesQuery(fiat: FiatCurrency) {
  const vs = fiat === 'usd' ? 'usd' : `${fiat},usd`
  return {
    queryFn: (context?: { signal?: AbortSignal }) => getEdge(`/market/price?ids=${COINS}&vs=${vs}`, context?.signal),
    queryKey: ['coin-prices', fiat] as const,
    staleTime: 60_000,
  }
}

/**
 * A token from its pools on the network, `/market/token/solana/<mint>`, by one request for every
 * screen that needs it: its price on Money, in a swap, and its name, picture and decimals.
 */
export function tokenAnswerQuery(mint: string) {
  return {
    queryFn: (context?: { signal?: AbortSignal }) =>
      getEdge(`/market/token/solana/${encodeURIComponent(mint)}`, context?.signal),
    queryKey: ['market-token', mint] as const,
    // "No data" is an answer, not a failure: asking again changes nothing.
    retry: (count: number, error: Error) => !(error instanceof NoMarketData) && count < 2,
    staleTime: 60_000,
  }
}
