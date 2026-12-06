import { Stack } from 'expo-router/stack'

import { useTheme } from '@/features/shell/data-access/use-theme'
import { ShellUiHeaderTitle } from '@/features/shell/ui/shell-ui-page-header'

export const unstable_settings = { anchor: 'index' }

export default function ChatsLayout() {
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
              icon="chatbubbles-outline"
              tintColor={tintColor}
              title="Chats"
            />
          ),
          title: 'Chats',
        }}
      />
      <Stack.Screen
        name="mia"
        options={{
          headerTitle: () => (
            <ShellUiHeaderTitle
              foregroundColor={foregroundColor}
              icon="chatbubble-ellipses-outline"
              tintColor={tintColor}
              title="Mia"
            />
          ),
          title: 'Mia',
        }}
      />
    </Stack>
  )
}
