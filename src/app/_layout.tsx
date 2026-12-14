import '../global.css'

import { useStore } from '@nanostores/react'
import { loadAsync as loadFonts, useFonts } from 'expo-font'
import { type Href, usePathname, useRouter } from 'expo-router'
import { Tabs } from 'expo-router/js-tabs'
import { ShareIntentProvider } from 'expo-share-intent'
import * as SplashScreen from 'expo-splash-screen'
import { StatusBar } from 'expo-status-bar'
import { useEffect, useRef } from 'react'
import { StyleSheet, View } from 'react-native'

import { loadAccount, useAccount } from '@/features/account/data-access/account-store'
import { InviteSheetHost } from '@/features/chats/chats-feature-invite-sheet'
import { ChatsListener } from '@/features/chats/chats-listener'
import { $pendingInvite, loadPendingInvite } from '@/features/chats/data-access/pending-invite'
import { invitePath } from '@/features/chats/util/invite'
import { AppProviders } from '@/features/core/data-access/app-providers'
import { $firstScreenShown } from '@/features/core/data-access/first-screen'
import { devTabScreens } from '@/features/dev/dev-gate'
import { useDeveloperMode } from '@/features/dev/dev-mode'
import { LENS_COPY } from '@/features/lens/lens-copy'
import { LensShareListener } from '@/features/lens/lens-share-listener'
import { startLockSession } from '@/features/lock/data-access/lock-session'
import { LockFeatureLayer } from '@/features/lock/lock-feature-layer'
import { $features, useFeatures, useLunkoPosition } from '@/features/my-lunko/data-access/features-store'
import { useResolvedBar } from '@/features/my-lunko/data-access/layout-store'
import { effectiveStartTab } from '@/features/my-lunko/util/features'
import { START_ROUTES } from '@/features/my-lunko/util/start-route'
import { SETTINGS_COPY } from '@/features/settings/settings-copy'
import { useCopy } from '@/i18n/language'
import { Icon } from '@/ui/icon'
import { usePalette, useSystemBackground } from '@/ui/look'
import { LunkoMark } from '@/ui/mark'
import { $screenLocked } from '@/ui/screen-locked'
import { TabBar, TabSwipeFrame } from '@/ui/tab-bar'
import { FONT_FILES } from '@/ui/text'

// The splash stays on screen until AppTabs is ready to draw; without this the router hides it on its
// first render, and the empty window shows before the first screen.
SplashScreen.preventAutoHideAsync().catch(() => undefined)
// The typeface starts loading with this file, while a cold start still reads the account for its start tab
// (+native-intent.tsx); `useFonts` below waits for the same load.
loadFonts(FONT_FILES).catch(() => undefined)

/** How long after start the plain photos of an older version are encrypted: after the first screen settles. */
const OLD_PHOTOS_AFTER_MS = 4_000

export default function Layout() {
  useEffect(() => {
    // The app lock first: with it on, the first screen opens under the lock layer.
    startLockSession()
    void loadAccount()
    // An invite tapped before sign-in waits on the phone; it opens once the person has signed in.
    void loadPendingInvite()
    // Photos an older version kept plain in Saved are encrypted once the first screen has settled.
    const later = setTimeout(() => {
      // Read only then: Saved is not part of the first screen.
      type Saved = typeof import('@/features/saved/data-access/saved-store')
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const saved = require('@/features/saved/data-access/saved-store') as Saved
      saved.encryptOldSavedPhotosSoon()
    }, OLD_PHOTOS_AFTER_MS)
    return () => clearTimeout(later)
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
  const palette = usePalette()
  const copy = useCopy(SETTINGS_COPY)
  const lensCopy = useCopy(LENS_COPY)
  const account = useAccount()
  const features = useFeatures()
  const lunkoPosition = useLunkoPosition()
  const resolvedBar = useResolvedBar()
  const developerMode = useDeveloperMode()
  const [fontsLoaded, fontError] = useFonts(FONT_FILES)
  const router = useRouter()
  const pathname = usePathname()
  const opened = useRef(false)
  const pendingInvite = useStore($pendingInvite)
  const screenLocked = useStore($screenLocked)
  useSystemBackground(palette)

  const ready = account.status !== 'loading' && (fontsLoaded || Boolean(fontError))
  const signedIn = account.status === 'ready'

  // The app opens on the start tab the person chose in My LUNKO, once per launch. A cold start already
  // lands there (+native-intent.tsx); a root reached any other way still goes to the start tab here.
  // The bare root "/" is Money's own address (its group adds no segment). A link that opened the app
  // on another screen keeps that screen, and so does an invite that waited for sign-in (below).
  const firstScreen = useRef<string | null>(null)
  useEffect(() => {
    if (!ready || !signedIn || opened.current) return
    opened.current = true
    firstScreen.current = pathname
    if (pathname !== '/' || $pendingInvite.get()) return
    const start = effectiveStartTab($features.get())
    if (start === 'money') return
    // The addresses of Chats and Lunko are also their paths once the move has landed.
    firstScreen.current = START_ROUTES[start]
    router.navigate(START_ROUTES[start])
  }, [pathname, ready, router, signedIn])

  // An invite that arrived before sign-in opens as soon as there is an account: the invite screen
  // takes it and forgets it, so it opens once. It opens over the chat list, so «Not now» and «back»
  // land on Chats.
  useEffect(() => {
    if (!ready || !signedIn || !pendingInvite) return
    router.push(invitePath(pendingInvite) as Href, { withAnchor: true })
  }, [pendingInvite, ready, router, signedIn])

  // The splash screen stays until the account and the typeface are read and the first screen is in
  // place, so neither sign-in, a fallback font nor Money on the way to the start tab shows for a
  // moment. It goes two frames after the move has landed, once that screen is drawn under the mark;
  // a move that never lands still lets it go after a second.
  const splashGone = useRef(false)
  // Work the first screen does not need waits until it is on screen: the messaging session (its library
  // alone is a large script) opens after that.
  const firstScreenShown = useStore($firstScreenShown)
  useEffect(() => {
    if (!ready || splashGone.current) return
    const hide = () => {
      if (splashGone.current) return
      splashGone.current = true
      SplashScreen.hide()
      requestAnimationFrame(() => $firstScreenShown.set(true))
    }
    const fallback = setTimeout(hide, 1000)
    let frame = 0
    if (!signedIn || pathname === firstScreen.current) {
      frame = requestAnimationFrame(() => {
        frame = requestAnimationFrame(hide)
      })
    }
    return () => {
      clearTimeout(fallback)
      cancelAnimationFrame(frame)
    }
  }, [pathname, ready, signedIn])

  if (!ready) return null

  const tabBarPosition = resolvedBar.placement === 'top' ? 'top' : resolvedBar.placement === 'side' ? 'left' : 'bottom'

  return (
    <TabSwipeFrame signedIn={signedIn}>
      <StatusBar animated style={palette.dark ? 'light' : 'dark'} />
      {/* A share from another app opens the Lens; before sign-in it waits, because the intent stays
          until it is handled. */}
      {signedIn && features.lens ? <LensShareListener /> : null}
      {/* A messenger keeps its chats current while it runs: new messages, new chats, requests. It starts
          once the first screen is drawn. */}
      {signedIn && firstScreenShown ? <ChatsListener /> : null}
      {/* «Invite to LUNKO»: one sheet, opened from Chats and from Menu. */}
      {signedIn ? <InviteSheetHost /> : null}
      {/* Under the lock layer the screens stay mounted but out of reach of TalkBack and other accessibility
          services: nothing of the app can be read or pressed through the lock. */}
      <View importantForAccessibility={screenLocked ? 'no-hide-descendants' : 'auto'} style={styles.fill}>
        <Tabs
          screenOptions={{
            headerShown: false,
            sceneStyle: { backgroundColor: palette.canvas },
            tabBarPosition,
          }}
          tabBar={(props) => <TabBar {...props} />}
        >
          {/* Four equal tabs, no button in the middle. A feature switched off in My LUNKO takes
            its tab with it; Chats and Me always stay. */}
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
                // In "Without Lunko" (`off`), the tab stays as "Lens" with a neutral icon.
                // Otherwise the Chat-Coil mark keeps the text colour, never the theme accent.
                tabBarIcon: ({ color, focused }) =>
                  lunkoPosition === 'off' ? (
                    <Icon color={String(color)} filled={focused} name="scan" />
                  ) : (
                    <LunkoMark quiet={!focused} size={24} />
                  ),
                title: lunkoPosition === 'off' ? lensCopy.title : copy.tabs.lunko,
              }}
            />
          </Tabs.Protected>
          <Tabs.Protected guard={signedIn}>
            <Tabs.Screen
              name="settings"
              options={{
                // Three lines and the word "Menu", since "Me" alone left people asking what it meant. The
                // selected tab keeps the three lines in its pill: Phosphor's filled list is a tile, not lines.
                tabBarIcon: ({ color }) => <Icon color={String(color)} name="list" />,
                title: copy.tabs.menu,
              }}
            />
          </Tabs.Protected>
          {/* Device check screens: only in builds for our own testing, only in developer mode. */}
          {devTabScreens(signedIn && developerMode)}
          <Tabs.Protected guard={!signedIn}>
            {/* The only screen before sign-in, so it must stay a visible tab: expo-router never shows a
              hidden one (`href: null`), and with no visible tab the navigator renders nothing. */}
            <Tabs.Screen name="welcome" options={{ tabBarStyle: { display: 'none' }, title: 'LUNKO' }} />
          </Tabs.Protected>
        </Tabs>
      </View>
      {/* The app lock: above every screen while it asks, a plain cover while the app is away. */}
      <LockFeatureLayer />
    </TabSwipeFrame>
  )
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
})
