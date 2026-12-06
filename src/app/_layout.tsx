import '../global.css'

import Ionicons from '@expo/vector-icons/Ionicons'
import { Tabs } from 'expo-router/js-tabs'
import { ShareIntentProvider } from 'expo-share-intent'
import { useEffect } from 'react'

import { loadAccount, useAccount } from '@/features/account/data-access/account-store'
import { AppProviders } from '@/features/core/data-access/app-providers'
import { devTabScreens } from '@/features/dev/dev-gate'
import { useDeveloperMode } from '@/features/dev/dev-mode'
import { LensShareListener } from '@/features/lens/lens-share-listener'
import { useTheme } from '@/features/shell/data-access/use-theme'

export default function Layout() {
  useEffect(() => {
    void loadAccount()
  }, [])

  return (
    <ShareIntentProvider>
      <AppProviders>
        <AppTabs />
      </AppProviders>
    </ShareIntentProvider>
  )
}

function AppTabs() {
  const { backgroundColor, isDark, mutedColor, tintColor } = useTheme()
  const account = useAccount()
  const developerMode = useDeveloperMode()

  // The splash screen stays until the account is read, so sign-in never flashes for a signed-in person.
  if (account.status === 'loading') return null
  const signedIn = account.status === 'ready'

  return (
    <>
      {/* A share from another app opens the Lens; before sign-in it waits, because the intent stays
          until it is handled. */}
      {signedIn ? <LensShareListener /> : null}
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
        <Tabs.Protected guard={signedIn}>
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
          {/* Four equal tabs, no button in the middle (P-03): the Lunko tab holds the Lens. */}
          <Tabs.Screen
            name="lunko"
            options={{
              tabBarIcon: ({ color, focused, size }) => (
                <Ionicons color={color as string} name={focused ? 'aperture' : 'aperture-outline'} size={size} />
              ),
              title: 'Lunko',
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
        </Tabs.Protected>
        {/* Device check screens: only in builds for our own testing, only in developer mode (B-09). */}
        {devTabScreens(signedIn && developerMode)}
        <Tabs.Protected guard={!signedIn}>
          {/* The only screen before sign-in, so it must stay a visible tab: expo-router never shows a
              hidden one (`href: null`), and with no visible tab the navigator renders nothing. */}
          <Tabs.Screen name="welcome" options={{ tabBarStyle: { display: 'none' }, title: 'Welcome' }} />
        </Tabs.Protected>
      </Tabs>
    </>
  )
}
