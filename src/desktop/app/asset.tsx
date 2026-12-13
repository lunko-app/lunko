import { Redirect, useLocalSearchParams } from 'expo-router'

import { $chosenAsset } from '@/desktop/chosen-asset'
import { placeHref } from '@/desktop/routes'
import type { AssetParams } from '@/features/market/market-feature-asset'

/** An asset address opened from elsewhere: the asset goes to the Market's memory, the address to the Market. */
export default function Asset() {
  const params = useLocalSearchParams<AssetParams>()
  if (params.id) $chosenAsset.set({ ...params })
  return <Redirect href={placeHref('market')} />
}
