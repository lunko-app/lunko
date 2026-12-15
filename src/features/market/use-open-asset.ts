import { useRouter } from 'expo-router'

import type { AssetParams } from '@/features/market/market-feature-asset'
import { useFeatures } from '@/features/my-lunko/data-access/features-store'
import { marketVisible } from '@/features/my-lunko/util/features'
import type { OpenerTab } from '@/features/wallet/util/opener-tab'

/**
 * Opens an asset's page; null while Market is switched off in My LUNKO, so the caller draws nothing to tap.
 * `opener` is the chat's or Lens's tab, so Back returns there (see useBackToOpener).
 * The computer's twin (./use-open-asset.web.ts) keeps the asset out of the address.
 */
export function useOpenAsset(): ((params: AssetParams, opener?: OpenerTab) => void) | null {
  const router = useRouter()
  const features = useFeatures()
  if (!marketVisible(features)) return null
  return (params, opener) =>
    router.push({ params: opener ? { ...params, opener } : params, pathname: '/(wallet)/asset' })
}
