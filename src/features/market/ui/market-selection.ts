import { createContext, useContext, useEffect } from 'react'

import type { MarketItem } from '@/features/market/data-access/market-screen'

/**
 * The asset a wide window shows beside the list, as `kind:id`, so its row in the list looks chosen.
 * A phone opens an asset as a page of its own and provides none.
 */
export const MarketSelection = createContext<string | null>(null)

export function selectionKey(kind: string, id: string): string {
  return `${kind}:${id}`
}

export function useMarketSelected(item: Pick<MarketItem, 'id' | 'kind'>): boolean {
  return useContext(MarketSelection) === selectionKey(item.kind, item.id)
}

/** The price and the day's change the asset beside the list shows, from its own answer. */
export type ShownQuote = { change24h: number | null; key: string; price: number | null }

/**
 * One price per screen: where the list and the asset are seen together, the asset reports what it
 * shows and the asset's row in the list shows the same, from the same answer at the same moment.
 * A phone shows one or the other and provides none.
 */
export const MarketShownQuote = createContext<{
  quote: ShownQuote | null
  report: (quote: ShownQuote | null) => void
} | null>(null)

/** What a list row shows: the asset's own figures beside it once it has them, the list's otherwise. */
export function quoteForRow(
  item: Pick<MarketItem, 'change24h' | 'id' | 'kind' | 'price'>,
  shown: ShownQuote | null,
): { change24h: number | null; price: number | null } {
  if (shown && shown.key === selectionKey(item.kind, item.id) && shown.price !== null) {
    return { change24h: shown.change24h, price: shown.price }
  }
  return { change24h: item.change24h, price: item.price }
}

/** The lists that place each row by its day's change: there the sign must match the list it stands in. */
const BY_CHANGE: ReadonlySet<string> = new Set(['gainers', 'losers'])

/**
 * The asset's own figures for the rows of a list, or none. In Rising and Falling a row stands where the list's own
 * change put it, so it keeps the list's figures: a fresher answer beside it could show a fall in Rising.
 */
export function shownQuoteForList(mode: string, shown: ShownQuote | null): ShownQuote | null {
  return BY_CHANGE.has(mode) ? null : shown
}

export function useRowQuote(item: Pick<MarketItem, 'change24h' | 'id' | 'kind' | 'price'>) {
  return quoteForRow(item, useContext(MarketShownQuote)?.quote ?? null)
}

/** The asset beside the list reports the price and change it shows; nothing happens on a phone. */
export function useReportShownQuote(key: string, price: number | null, change24h: number | null): void {
  const report = useContext(MarketShownQuote)?.report
  useEffect(() => {
    if (!report) return undefined
    report({ change24h, key, price })
    return () => report(null)
  }, [report, key, price, change24h])
}
