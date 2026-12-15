import { useRouter } from 'expo-router'

import { $chosenAsset } from '@/desktop/chosen-asset'
import { placeHref } from '@/desktop/routes'
import type { AssetParams } from '@/features/market/market-feature-asset'
import { useFeatures } from '@/features/my-lunko/data-access/features-store'
import { marketVisible } from '@/features/my-lunko/util/features'
import type { OpenerTab } from '@/features/wallet/util/opener-tab'

/**
 * Opens an asset in the computer's Market: the asset is kept in memory, the address names the place only. Null
 * while Market is switched off, as on the phone.
 */
export function useOpenAsset(): ((params: AssetParams, opener?: OpenerTab) => void) | null {
  const router = useRouter()
  const features = useFeatures()
  if (!marketVisible(features)) return null
  return (params) => {
    $chosenAsset.set(params)
    router.navigate(placeHref('market'))
  }
}
