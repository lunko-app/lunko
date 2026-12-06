import Ionicons from '@expo/vector-icons/Ionicons'
import { Tabs } from 'expo-router/js-tabs'
import { Stack } from 'expo-router/stack'
import type { ReactElement } from 'react'

import { ShellUiHeaderTitle } from '@/features/shell/ui/shell-ui-page-header'

// Layout children for the device check screens. Arrays, never null: expo-router warns about every
// layout child that is not a screen.

/** The Tools tab: shown only after sign-in and only in developer mode (B-09). */
export function devTabScreens(visible: boolean): ReactElement[] {
  return [
    <Tabs.Protected guard={visible} key="tools">
      <Tabs.Screen
        name="tools"
        options={{
          tabBarIcon: ({ color, focused, size }) => (
            <Ionicons color={color as string} name={focused ? 'construct' : 'construct-outline'} size={size} />
          ),
          title: 'Tools',
        }}
      />
    </Tabs.Protected>,
  ]
}

/** The network screen under Settings. */
export function devSettingsScreens(foregroundColor: string, tintColor: string): ReactElement[] {
  return [
    <Stack.Screen
      key="cluster"
      name="cluster"
      options={{
        headerTitle: () => (
          <ShellUiHeaderTitle
            foregroundColor={foregroundColor}
            icon="server-outline"
            tintColor={tintColor}
            title="Network"
          />
        ),
        title: 'Network',
      }}
    />,
  ]
}
