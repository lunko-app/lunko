import { useLocalSearchParams } from 'expo-router'
import { MarketFeatureAsset } from '@/features/market/market-feature-asset'
import { useBackToOpener } from '@/features/wallet/use-back-to-opener'

export default function Asset() {
  const { opener } = useLocalSearchParams<{ opener?: string }>()
  // Opened from a chat, Back returns there, not to Money (see useBackToOpener).
  const back = useBackToOpener(opener)
  return <MarketFeatureAsset onBack={back} />
}
