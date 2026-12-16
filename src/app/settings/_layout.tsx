import { Stack } from 'expo-router/stack'

import { devSettingsScreens } from '@/features/dev/dev-gate'
import { SETTINGS_COPY } from '@/features/settings/settings-copy'
import { useTheme } from '@/features/shell/data-access/use-theme'
import { useCopy } from '@/i18n/language'
import { usePalette } from '@/ui/look'
import { stackOptions } from '@/ui/stack'

export default function SettingsLayout() {
  const palette = usePalette()
  const copy = useCopy(SETTINGS_COPY)
  const { foregroundColor, tintColor } = useTheme()

  return (
    <Stack screenOptions={{ gestureEnabled: true, ...stackOptions(palette) }}>
      <Stack.Screen name="index" options={{ headerShown: false, title: copy.title }} />
      {/* About LUNKO draws its own top, as the other screens of the menu do. */}
      <Stack.Screen name="about" options={{ headerShown: false, title: copy.about }} />
      {/* My QR code draws its own top, the same as from Chats. */}
      <Stack.Screen name="qr" options={{ headerShown: false }} />
      {/* Blocked people and account deletion draw their own tops too. */}
      <Stack.Screen name="blocked" options={{ headerShown: false }} />
      <Stack.Screen name="delete-account" options={{ headerShown: false }} />
      {/* Feedback to the LUNKO team, My LUNKO, the language and the currency draw their own tops. */}
      <Stack.Screen name="my-lunko" options={{ headerShown: false }} />
      <Stack.Screen name="feedback" options={{ headerShown: false }} />
      <Stack.Screen name="language" options={{ headerShown: false }} />
      <Stack.Screen name="currency" options={{ headerShown: false }} />
      {/* The recovery key draws its own top and keeps out of screenshots. */}
      <Stack.Screen name="recovery-key" options={{ headerShown: false }} />
      <Stack.Screen name="devices" options={{ headerShown: false }} />
      {/* The app lock and the duress PIN draw their own tops and keep out of screenshots. */}
      <Stack.Screen name="lock" options={{ headerShown: false }} />
      {/* The network screen is a device check tool: a build for people has no such route. */}
      {devSettingsScreens(foregroundColor, tintColor)}
    </Stack>
  )
}
