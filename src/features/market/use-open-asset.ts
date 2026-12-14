import { useRouter } from 'expo-router'

import type { AssetParams } from '@/features/market/market-feature-asset'

/** Opens an asset's page. The computer's twin (./use-open-asset.web.ts) keeps the asset out of the address. */
export function useOpenAsset(): (params: AssetParams) => void {
  const router = useRouter()
  return (params) => router.push({ params, pathname: '/asset' })
}
