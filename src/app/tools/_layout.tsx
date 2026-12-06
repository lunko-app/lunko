import { Stack } from 'expo-router/stack'

import { useTheme } from '@/features/shell/data-access/use-theme'
import { ShellUiHeaderTitle } from '@/features/shell/ui/shell-ui-page-header'

// A tool opened directly keeps the Tools list underneath, so that back leads to it.
export const unstable_settings = { anchor: 'index' }

export default function ToolsLayout() {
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
              icon="construct-outline"
              tintColor={tintColor}
              title="Tools"
            />
          ),
          title: 'Tools',
        }}
      />
      <Stack.Screen
        name="messaging"
        options={{
          headerTitle: () => (
            <ShellUiHeaderTitle
              foregroundColor={foregroundColor}
              icon="chatbubbles-outline"
              tintColor={tintColor}
              title="Messaging"
            />
          ),
          title: 'Messaging',
        }}
      />
      <Stack.Screen
        name="translate"
        options={{
          headerTitle: () => (
            <ShellUiHeaderTitle
              foregroundColor={foregroundColor}
              icon="language-outline"
              tintColor={tintColor}
              title="Translation"
            />
          ),
          title: 'Translation',
        }}
      />
      <Stack.Screen
        name="voice"
        options={{
          headerTitle: () => (
            <ShellUiHeaderTitle
              foregroundColor={foregroundColor}
              icon="mic-outline"
              tintColor={tintColor}
              title="Voice"
            />
          ),
          title: 'Voice',
        }}
      />
      <Stack.Screen
        name="hidden"
        options={{
          headerTitle: () => (
            <ShellUiHeaderTitle
              foregroundColor={foregroundColor}
              icon="eye-off-outline"
              tintColor={tintColor}
              title="Hidden amounts"
            />
          ),
          title: 'Hidden amounts',
        }}
      />
      <Stack.Screen
        name="wallet-actions"
        options={{
          headerTitle: () => (
            <ShellUiHeaderTitle
              foregroundColor={foregroundColor}
              icon="wallet-outline"
              tintColor={tintColor}
              title="Wallet actions"
            />
          ),
          title: 'Wallet actions',
        }}
      />
    </Stack>
  )
}
