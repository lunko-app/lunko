import { Stack } from 'expo-router/stack'

import { usePalette } from '@/ui/look'
import { stackOptions } from '@/ui/stack'

// The Lunko tab: the Lens now; the personal agent joins it later. The Lens draws its
// own top: the large title over the Veil's light, like the other tabs.
export default function LunkoLayout() {
  const palette = usePalette()
  return (
    <Stack screenOptions={{ gestureEnabled: true, ...stackOptions(palette), headerShown: false }}>
      <Stack.Screen name="index" />
    </Stack>
  )
}
