import type { Attribution } from '@/features/market/data-access/market-edge'
import type { UsdRate } from '@/features/market/data-access/use-usd-rate'
import { cardMoneyMeta } from '@/features/market/util/card-currency'
import type { FiatCurrency } from '@/i18n/currency'

export interface MoneyRowSource {
  asOf: string
  attribution: Attribution[]
  stale: boolean
}

/**
 * Where a price in a chat money row comes from and when: the search answer's source and time, merged with the
 * exchange rate's when the person's currency is not the dollar (the older time wins). Without a search answer
 * only the rate stands behind the figure. Null when no market figure is shown, so no line is drawn.
 */
export function moneyRowSource({
  currency,
  priced,
  rate,
  search,
}: {
  currency: FiatCurrency
  priced: boolean
  rate: UsdRate | null
  search: { asOf: string; attribution: Attribution[]; stale: boolean } | undefined
}): MoneyRowSource | null {
  if (!priced) return null
  if (search?.asOf) {
    return {
      ...cardMoneyMeta({ asOf: search.asOf, attribution: search.attribution }, currency, rate),
      stale: search.stale,
    }
  }
  if (currency !== 'usd' && rate?.asOf) return { asOf: rate.asOf, attribution: rate.attribution, stale: false }
  return null
}
