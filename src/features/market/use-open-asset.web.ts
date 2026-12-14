import { useRouter } from 'expo-router'

import { $chosenAsset } from '@/desktop/chosen-asset'
import { placeHref } from '@/desktop/routes'
import type { AssetParams } from '@/features/market/market-feature-asset'

/** Opens an asset in the computer's Market: the asset is kept in memory, the address names the place only. */
export function useOpenAsset(): (params: AssetParams) => void {
  const router = useRouter()
  return (params) => {
    $chosenAsset.set(params)
    router.navigate(placeHref('market'))
  }
}
