import { createContext, useContext } from 'react'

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
