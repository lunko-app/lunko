import { Stack } from 'expo-router/stack'

import { LockFeatureMoneyGate } from '@/features/lock/lock-feature-money-gate'
import { usePalette } from '@/ui/look'
import { stackOptions } from '@/ui/stack'

export const unstable_settings = { anchor: 'index' }

// Money and everything opened from it draw their own tops: the large title, the Market header,
// an asset page, the swap screen and the activity list.
export default function MoneyLayout() {
  const palette = usePalette()
  return (
    <>
      {/* The app lock asks on entering Money and keeps every Money screen out of screenshots. */}
      <LockFeatureMoneyGate />
      <Stack screenOptions={{ gestureEnabled: true, ...stackOptions(palette), headerShown: false }}>
        <Stack.Screen name="index" />
        <Stack.Screen name="market" />
        <Stack.Screen name="asset" />
        <Stack.Screen name="swap" />
        <Stack.Screen name="activity" />
      </Stack>
    </>
  )
}
