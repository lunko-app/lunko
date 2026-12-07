import '../global.css'

import { useFonts } from 'expo-font'
import { usePathname, useRouter } from 'expo-router'
import { Tabs } from 'expo-router/js-tabs'
import { ShareIntentProvider } from 'expo-share-intent'
import { StatusBar } from 'expo-status-bar'
import { useEffect, useRef } from 'react'

import { loadAccount, useAccount } from '@/features/account/data-access/account-store'
import { AppProviders } from '@/features/core/data-access/app-providers'
import { devTabScreens } from '@/features/dev/dev-gate'
import { useDeveloperMode } from '@/features/dev/dev-mode'
import { LensShareListener } from '@/features/lens/lens-share-listener'
import { $features, useFeatures } from '@/features/my-lunko/data-access/features-store'
import { effectiveStartTab } from '@/features/my-lunko/util/features'
import { SETTINGS_COPY } from '@/features/settings/settings-copy'
import { useCopy } from '@/i18n/language'
import { Icon } from '@/ui/icon'
import { usePalette, useSystemBackground } from '@/ui/look'
import { LunkoMark } from '@/ui/mark'
import { TabBar } from '@/ui/tab-bar'
import { FONT_FILES } from '@/ui/text'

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

const START_ROUTES = { chats: '/chats', lunko: '/lunko', money: '/(wallet)' } as const

function AppTabs() {
  const palette = usePalette()
  const copy = useCopy(SETTINGS_COPY)
  const account = useAccount()
  const features = useFeatures()
  const developerMode = useDeveloperMode()
  const [fontsLoaded, fontError] = useFonts(FONT_FILES)
  const router = useRouter()
  const pathname = usePathname()
  const opened = useRef(false)
  useSystemBackground(palette)

  const ready = account.status !== 'loading' && (fontsLoaded || Boolean(fontError))
  const signedIn = account.status === 'ready'

  // The app opens on the start tab the person chose in My LUNKO (P-14 (9)), once per launch. The
  // bare root "/" is Money's own address (its group adds no segment), so the root goes to the start
  // tab; a link that opened the app on another screen keeps that screen.
  useEffect(() => {
    if (!ready || !signedIn || opened.current) return
    opened.current = true
    if (pathname !== '/') return
    const start = effectiveStartTab($features.get())
    if (start !== 'money') router.navigate(START_ROUTES[start])
  }, [pathname, ready, router, signedIn])

  // The splash screen stays until the account and the typeface are read, so neither sign-in nor a
  // fallback font flashes for a moment.
  if (!ready) return null

  return (
    <>
      <StatusBar animated style={palette.dark ? 'light' : 'dark'} />
      {/* A share from another app opens the Lens; before sign-in it waits, because the intent stays
          until it is handled. */}
      {signedIn && features.lens ? <LensShareListener /> : null}
      <Tabs
        screenOptions={{ headerShown: false, sceneStyle: { backgroundColor: palette.canvas } }}
        tabBar={(props) => <TabBar {...props} />}
      >
        {/* Four equal tabs, no button in the middle (P-03). A feature switched off in My LUNKO takes
            its tab with it (P-14 (1)); Chats and Me always stay. */}
        <Tabs.Protected guard={signedIn}>
          <Tabs.Screen
            name="chats"
            options={{
              tabBarIcon: ({ color, focused }) => <Icon color={String(color)} filled={focused} name="chats-circle" />,
              title: copy.tabs.chats,
            }}
          />
        </Tabs.Protected>
        <Tabs.Protected guard={signedIn && features.money}>
          <Tabs.Screen
            name="(wallet)"
            options={{
              tabBarIcon: ({ color, focused }) => <Icon color={String(color)} filled={focused} name="wallet" />,
              title: copy.tabs.money,
            }}
          />
        </Tabs.Protected>
        <Tabs.Protected guard={signedIn && features.lens}>
          <Tabs.Screen
            name="lunko"
            options={{
              tabBarIcon: ({ color }) => <LunkoMark color={String(color)} size={24} />,
              title: copy.tabs.lunko,
            }}
          />
        </Tabs.Protected>
        <Tabs.Protected guard={signedIn}>
          <Tabs.Screen
            name="settings"
            options={{
              // Three lines and the word "Menu": the owner's own words, "what is 'me'?" (P-03, C-97). The
              // selected tab keeps the three lines in its pill: Phosphor's filled list is a tile, not lines.
              tabBarIcon: ({ color }) => <Icon color={String(color)} name="list" />,
              title: copy.tabs.menu,
            }}
          />
        </Tabs.Protected>
        {/* Device check screens: only in builds for our own testing, only in developer mode (B-09). */}
        {devTabScreens(signedIn && developerMode)}
        <Tabs.Protected guard={!signedIn}>
          {/* The only screen before sign-in, so it must stay a visible tab: expo-router never shows a
              hidden one (`href: null`), and with no visible tab the navigator renders nothing. */}
          <Tabs.Screen name="welcome" options={{ tabBarStyle: { display: 'none' }, title: 'LUNKO' }} />
        </Tabs.Protected>
      </Tabs>
    </>
  )
}
