import { Stack } from 'expo-router/stack'

import { devSettingsScreens } from '@/features/dev/dev-gate'
import { useTheme } from '@/features/shell/data-access/use-theme'
import { ShellUiHeaderTitle } from '@/features/shell/ui/shell-ui-page-header'

export default function SettingsLayout() {
  const { foregroundColor, navigationHeaderOptions, tintColor } = useTheme()

  return (
    <Stack
      screenOptions={{
        gestureEnabled: true,
        ...navigationHeaderOptions,
      }}
    >
      <Stack.Screen
        name="index"
        options={{
          headerTitle: () => (
            <ShellUiHeaderTitle
              foregroundColor={foregroundColor}
              icon="settings-outline"
              tintColor={tintColor}
              title="Settings"
            />
          ),
          title: 'Settings',
        }}
      />
      <Stack.Screen
        name="about"
        options={{
          headerTitle: () => (
            <ShellUiHeaderTitle
              foregroundColor={foregroundColor}
              icon="information-circle-outline"
              tintColor={tintColor}
              title="About"
            />
          ),
          title: 'About',
        }}
      />
      {/* The network screen is a device check tool: a build for people has no such route (B-09). */}
      {devSettingsScreens(foregroundColor, tintColor)}
    </Stack>
  )
}
