import { useQueries, useQuery } from '@tanstack/react-query'

import {
  type Attribution,
  type EdgeAnswer,
  getEdge,
  NoMarketData,
  numberOf,
  objectOf,
  textOf,
} from '@/features/market/data-access/market-edge'
import { fromBaseUnits } from '@/features/pay/util/pay-request'
import type { TokenHolding } from '@/features/wallet/util/wallet-tokens'

// «≈ ₴» for any token the wallet holds, a bought stock included: the token's dollar price from its
// pools on the network (by mint, never by ticker), times the dollar in hryvnias. Both come from
// Lunko Edge and are computed when the person looks, never stored (A-10).
//
// Anyone can send any token to any address. A token with no price is listed by no name: "My money"
// counts it in one quiet line, so a gift named "Claim $5000 at …" never reaches the screen.

export interface TokenEstimate {
  /** The amount in hryvnias, approximate. */
  uah: number
  asOf: string
  attribution: Attribution[]
}

/** The token's price in dollars from `/market/token/solana/<mint>`. */
export function usdPriceFrom(answer: EdgeAnswer): number | null {
  return numberOf(objectOf(objectOf(objectOf(answer.data).data).attributes).price_usd)
}

/** Hryvnias in one dollar, from the price of USD Coin in both. */
export function uahPerUsdFrom(answer: EdgeAnswer): number | null {
  const coin = objectOf(objectOf(answer.data)['usd-coin'])
  const uah = numberOf(coin.uah)
  const usd = numberOf(coin.usd)
  return uah !== null && usd !== null && usd > 0 ? uah / usd : null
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
  /** Listed; its «≈ ₴» waits only for the hryvnia rate. */
  | { estimate: TokenEstimate | null; kind: 'priced' }

export function tokenEstimateFrom(token: EdgeAnswer, rate: EdgeAnswer, amount: number): TokenEstimate | null {
  const price = usdPriceFrom(token)
  const uahPerUsd = uahPerUsdFrom(rate)
  if (price === null || uahPerUsd === null || !Number.isFinite(amount)) return null
  const attribution = [...token.attribution, ...rate.attribution].filter(
    (line, index, all) => all.findIndex((other) => other.url === line.url) === index,
  )
  // The older of the two times: the estimate is no fresher than either price behind it.
  const asOf = token.asOf < rate.asOf ? token.asOf : rate.asOf
  return { asOf, attribution, uah: price * uahPerUsd * amount }
}

/** The price state of one holding from Edge's answer (or its "no data") and the hryvnia rate. */
export function holdingPriceFrom(
  holding: TokenHolding,
  answer: EdgeAnswer | undefined,
  error: unknown,
  rate: EdgeAnswer | undefined,
): HoldingPrice {
  if (error instanceof NoMarketData) return { kind: 'none' }
  if (!answer) return { kind: 'waiting' }
  if (!isListable(answer)) return { kind: 'none' }
  const amount = Number(fromBaseUnits(holding.units, holding.decimals))
  return { estimate: rate ? tokenEstimateFrom(answer, rate, amount) : null, kind: 'priced' }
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
  const rate = useQuery({
    enabled: enabled && holdings.length > 0,
    queryFn: () => getEdge('/market/price?ids=usd-coin&vs=uah,usd'),
    queryKey: ['uah-per-usd'],
    staleTime: 60_000,
  })
  return holdings.map((holding, index) =>
    holdingPriceFrom(holding, prices[index]?.data, prices[index]?.error, rate.data),
  )
}
