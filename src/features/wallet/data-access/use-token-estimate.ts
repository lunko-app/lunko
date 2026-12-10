import { useQueries } from '@tanstack/react-query'

import {
  type EdgeAnswer,
  getEdge,
  NoMarketData,
  numberOf,
  objectOf,
  textOf,
} from '@/features/market/data-access/market-edge'
import { type FiatAmount, fiatFromUsd, type UsdRate, useUsdRate } from '@/features/market/data-access/use-usd-rate'
import { fromBaseUnits } from '@/features/pay/util/pay-request'
import type { TokenHolding } from '@/features/wallet/util/wallet-tokens'
import type { FiatCurrency } from '@/i18n/currency'
import { useCurrency } from '@/i18n/currency-store'

// «≈» for any token the wallet holds, a bought stock included: the token's dollar price from its
// pools on the network (by mint, never by ticker), times the dollar in the person's currency (C-139).
// Both come from Lunko Edge and are computed when the person looks, never stored (A-10).
//
// Anyone can send any token to any address. A token with no price is listed by no name: "My money"
// counts it in one quiet line, so a gift named "Claim $5000 at …" never reaches the screen.

export type TokenEstimate = FiatAmount

/** The token's price in dollars from `/market/token/solana/<mint>`. */
export function usdPriceFrom(answer: EdgeAnswer): number | null {
  return numberOf(objectOf(objectOf(objectOf(answer.data).data).attributes).price_usd)
}

/** A name that is an address or an offer: a token sent with such a name is bait, never a holding. */
const BAIT =
  /https?:|www\.|t\.me\/|\.(?:app|cc|club|co|com|fun|gg|info|io|live|ly|me|net|online|org|pro|site|so|to|top|vip|xyz)\b|\b(?:airdrop|claim|free|gift|reward|visit)\b/i

export function looksLikeBait(text: string | null): boolean {
  return text !== null && BAIT.test(text)
}

/** Edge prices this token and its name is no bait: the only kind "My money" lists by name. */
export function isListable(answer: EdgeAnswer): boolean {
  const attributes = objectOf(objectOf(objectOf(answer.data).data).attributes)
  const price = usdPriceFrom(answer)
  return (
    price !== null && price > 0 && !looksLikeBait(textOf(attributes.symbol)) && !looksLikeBait(textOf(attributes.name))
  )
}

/** What "My money" knows of a holding's price. */
export type HoldingPrice =
  /** Still loading, or Edge did not answer: neither listed nor counted yet. */
  | { kind: 'waiting' }
  /** No price from Edge, or a bait name: counted in "N more without a price", never named. */
  | { kind: 'none' }
  /** Listed; its «≈» waits only for the dollar's rate in the person's currency. */
  | { estimate: TokenEstimate | null; kind: 'priced' }

export function tokenEstimateFrom(
  token: EdgeAnswer,
  rate: UsdRate | null,
  amount: number,
  currency: FiatCurrency,
): TokenEstimate | null {
  const price = usdPriceFrom(token)
  if (price === null || !Number.isFinite(amount)) return null
  return fiatFromUsd(price * amount, token, rate, currency)
}

/** The price state of one holding from Edge's answer (or its "no data") and the dollar's rate. */
export function holdingPriceFrom(
  holding: TokenHolding,
  answer: EdgeAnswer | undefined,
  error: unknown,
  rate: UsdRate | null,
  currency: FiatCurrency,
): HoldingPrice {
  if (error instanceof NoMarketData) return { kind: 'none' }
  if (!answer) return { kind: 'waiting' }
  if (!isListable(answer)) return { kind: 'none' }
  const amount = Number(fromBaseUnits(holding.units, holding.decimals))
  return { estimate: tokenEstimateFrom(answer, rate, amount, currency), kind: 'priced' }
}

/** The price state of each holding, in the same order. */
export function useHoldingPrices(holdings: readonly TokenHolding[], enabled: boolean): HoldingPrice[] {
  const prices = useQueries({
    queries: holdings.map((holding) => ({
      enabled,
      queryFn: () => getEdge(`/market/token/solana/${encodeURIComponent(holding.mint)}`),
      queryKey: ['token-price', holding.mint],
      // "No data" is an answer, not a failure: asking again changes nothing.
      retry: (count: number, error: Error) => !(error instanceof NoMarketData) && count < 2,
      staleTime: 60_000,
    })),
  })
  const currency = useCurrency()
  const rate = useUsdRate(currency, enabled && holdings.length > 0)
  return holdings.map((holding, index) =>
    holdingPriceFrom(holding, prices[index]?.data, prices[index]?.error, rate, currency),
  )
}
