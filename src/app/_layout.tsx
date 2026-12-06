import '../global.css'

import Ionicons from '@expo/vector-icons/Ionicons'
import { Tabs } from 'expo-router/js-tabs'
import { ShareIntentProvider } from 'expo-share-intent'
import { DEVICE_TOOLS } from '@/core/config'
import { AppProviders } from '@/features/core/data-access/app-providers'
import { ShareFeatureListener } from '@/features/share/share-feature-listener'
import { useTheme } from '@/features/shell/data-access/use-theme'

export default function Layout() {
  return (
    <ShareIntentProvider>
      <AppProviders>
        <ShareFeatureListener />
        <AppTabs />
      </AppProviders>
    </ShareIntentProvider>
  )
}

function AppTabs() {
  const { backgroundColor, isDark, mutedColor, tintColor } = useTheme()

  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        sceneStyle: { backgroundColor },
        tabBarActiveTintColor: tintColor,
        tabBarHideOnKeyboard: true,
        tabBarInactiveTintColor: mutedColor,
        tabBarStyle: {
          backgroundColor,
          borderTopColor: isDark ? '#1F2937' : '#E5E7EB',
        },
      }}
    >
      <Tabs.Screen
        name="chats"
        options={{
          tabBarIcon: ({ color, focused, size }) => (
            <Ionicons color={color as string} name={focused ? 'chatbubbles' : 'chatbubbles-outline'} size={size} />
          ),
          title: 'Chats',
        }}
      />
      <Tabs.Screen
        name="(wallet)"
        options={{
          tabBarIcon: ({ color, focused, size }) => (
            <Ionicons color={color as string} name={focused ? 'wallet' : 'wallet-outline'} size={size} />
          ),
          // On screen the tab is "Money", never "Wallet".
          title: 'Money',
        }}
      />
      <Tabs.Screen
        name="tools"
        options={{
          // Device check screens stay out of a build that other people use.
          href: DEVICE_TOOLS ? undefined : null,
          tabBarIcon: ({ color, focused, size }) => (
            <Ionicons color={color as string} name={focused ? 'construct' : 'construct-outline'} size={size} />
          ),
          title: 'Tools',
        }}
      />
      <Tabs.Screen
        name="settings"
        options={{
          tabBarIcon: ({ color, focused, size }) => (
            <Ionicons color={color as string} name={focused ? 'settings' : 'settings-outline'} size={size} />
          ),
          title: 'Settings',
        }}
      />
    </Tabs>
  )
}
