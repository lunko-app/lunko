import { Stack } from 'expo-router/stack'

import { usePalette } from '@/ui/look'
import { stackOptions } from '@/ui/stack'

export const unstable_settings = { anchor: 'index' }

// The chat list and each chat draw their own tops: the large title and the chat header.
export default function ChatsLayout() {
  const palette = usePalette()
  return (
    <Stack screenOptions={{ gestureEnabled: true, ...stackOptions(palette), headerShown: false }}>
      <Stack.Screen name="index" />
      <Stack.Screen name="mia" />
      <Stack.Screen name="person" />
      <Stack.Screen name="invite" />
      <Stack.Screen name="scan" />
      <Stack.Screen name="qr" />
      <Stack.Screen name="report" />
      <Stack.Screen name="space" />
      <Stack.Screen name="new-space" />
      <Stack.Screen name="new" />
      <Stack.Screen name="saved" />
    </Stack>
  )
}
