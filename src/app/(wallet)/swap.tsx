import { useLocalSearchParams } from 'expo-router'
import { SwapFeatureScreen } from '@/features/swap/swap-feature-screen'
import { type SwapOpenParams, swapScreenKey } from '@/features/swap/util/swap-screen-key'
import { useBackToOpener } from '@/features/wallet/use-back-to-opener'

export default function Swap() {
  const params = useLocalSearchParams<SwapOpenParams & { opener?: string }>()
  // Opened from a chat or Lens, Back returns there, not to Money (see useBackToOpener).
  const back = useBackToOpener(params.opener)
  // A new open with another asset or amount starts the screen again (see swapScreenKey).
  return <SwapFeatureScreen key={swapScreenKey(params)} onBack={back} />
}
