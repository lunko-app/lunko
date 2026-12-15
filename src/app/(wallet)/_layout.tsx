import { Stack } from 'expo-router/stack'

import { LockFeatureMoneyGate } from '@/features/lock/lock-feature-money-gate'
import { useFeatures } from '@/features/my-lunko/data-access/features-store'
import { marketVisible, swapVisible } from '@/features/my-lunko/util/features'
import { usePalette } from '@/ui/look'
import { stackOptions } from '@/ui/stack'

export const unstable_settings = { anchor: 'index' }

// Money and everything opened from it draw their own tops: the large title, the Market header,
// an asset page, the swap screen and the activity list. Market, the asset pages and Swap exist only while
// their switches in My LUNKO are on: switched off, no link, button or back step reaches them, and an open
// one closes.
export default function MoneyLayout() {
  const palette = usePalette()
  const features = useFeatures()
  return (
    <>
      {/* The app lock asks on entering Money and keeps every Money screen out of screenshots. */}
      <LockFeatureMoneyGate />
      <Stack screenOptions={{ gestureEnabled: true, ...stackOptions(palette), headerShown: false }}>
        <Stack.Screen name="index" />
        <Stack.Protected guard={marketVisible(features)}>
          <Stack.Screen name="market" />
          <Stack.Screen name="asset" />
        </Stack.Protected>
        <Stack.Protected guard={swapVisible(features)}>
          <Stack.Screen name="swap" />
        </Stack.Protected>
        <Stack.Screen name="activity" />
      </Stack>
    </>
  )
}
