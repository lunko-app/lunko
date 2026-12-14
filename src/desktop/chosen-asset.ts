import { atom } from 'nanostores'

import type { AssetParams } from '@/features/market/market-feature-asset'

/**
 * The asset the computer's Market shows, kept in memory only. The address keeps no asset: the window's
 * engine writes every address it visits into a journal on disk, and which assets a person looks at
 * is theirs. Returning to the Market finds the same asset; a restart starts on the list.
 */
export const $chosenAsset = atom<AssetParams | null>(null)
