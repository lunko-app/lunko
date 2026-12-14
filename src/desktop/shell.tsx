import { useStore } from '@nanostores/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { useFonts } from 'expo-font'
import { Slot, usePathname, useRouter } from 'expo-router'
import { Suspense, useEffect, useState } from 'react'
import { Pressable, type PressableStateCallbackType, StyleSheet, View } from 'react-native'

import {
  $localStoreSealed,
  flushLocalStore,
  insideDesktopShell,
  startOverOnThisComputer,
} from '@/adapters/storage/local-store'
import { DESKTOP_COPY } from '@/desktop/desktop-copy'
import { loadDeviceLanguage } from '@/desktop/device-language'
import { type DesktopPlace, placeHref, placeOf } from '@/desktop/routes'
import { MARKET_SCREEN_COPY } from '@/features/market/market-screen-copy'
import { SAVED_COPY } from '@/features/saved/saved-copy'
import { SETTINGS_COPY } from '@/features/settings/settings-copy'
import { useCopy } from '@/i18n/language'
import { Button } from '@/ui/button'
import { Icon, type IconName } from '@/ui/icon'
import { layout, radius, space, usePalette, useSystemBackground } from '@/ui/look'
import { LunkoColorMark } from '@/ui/mark'
import { Sheet } from '@/ui/sheet'
import { FONT_FILES, Txt } from '@/ui/text'

// The computer's window: a rail with the logo and the places on the left, the place itself on the
// right. This module loads only after the local store is open (./app/_layout.tsx), so every store
// the screens read at start already holds what this computer kept.

loadDeviceLanguage()

const queryClient = new QueryClient()

const PLACES: readonly { place: DesktopPlace; icon: IconName }[] = [
  { icon: 'chart-line-up', place: 'market' },
  { icon: 'bookmark-simple', place: 'saved' },
]

export default function DesktopShell({ storeFailed }: { storeFailed: boolean }) {
  const palette = usePalette()
  const [fontsLoaded, fontError] = useFonts(FONT_FILES)
  useSystemBackground(palette)
  useFlushOnClose()
  // Set by any read that meets a value Windows no longer opens, at start or later (Saved opens later).
  const sealed = useStore($localStoreSealed)

  if (!fontsLoaded && !fontError) return <View style={[styles.fill, { backgroundColor: palette.canvas }]} />
  if (sealed) return <StoreSealed />
  if (storeFailed) return <StoreFailed />

  return (
    <QueryClientProvider client={queryClient}>
      <View style={[styles.window, { backgroundColor: palette.canvas }]}>
        <Rail />
        <View style={styles.fill}>
          <Suspense fallback={null}>
            <Slot />
          </Suspense>
        </View>
      </View>
    </QueryClientProvider>
  )
}

function Rail() {
  const palette = usePalette()
  const router = useRouter()
  const current = placeOf(usePathname())
  const label: Record<DesktopPlace, string> = {
    market: useCopy(MARKET_SCREEN_COPY).market,
    saved: useCopy(SAVED_COPY).title,
    settings: useCopy(SETTINGS_COPY).tabs.menu,
  }
  const go = (place: DesktopPlace) => {
    if (place !== current) router.navigate(placeHref(place))
  }

  return (
    <View role="tablist" style={[styles.rail, { backgroundColor: palette.surface, borderRightColor: palette.border }]}>
      <View style={styles.mark}>
        <LunkoColorMark size={space[8]} />
      </View>
      {PLACES.map(({ icon, place }) => (
        <RailItem focused={current === place} icon={icon} key={place} label={label[place]} onPress={() => go(place)} />
      ))}
      <View style={styles.fill} />
      <RailItem focused={current === 'settings'} icon="list" label={label.settings} onPress={() => go('settings')} />
    </View>
  )
}

function RailItem({
  focused,
  icon,
  label,
  onPress,
}: {
  focused: boolean
  icon: IconName
  label: string
  onPress: () => void
}) {
  const palette = usePalette()
  const color = focused ? palette.accentText : palette.text2
  return (
    <Pressable
      accessibilityLabel={label}
      accessibilityRole="tab"
      aria-selected={focused}
      onPress={onPress}
      style={(state) => {
        const { hovered, pressed } = state as PressableStateCallbackType & { hovered?: boolean }
        return [
          styles.item,
          focused ? { backgroundColor: palette.accentTint } : hovered ? { backgroundColor: palette.sunken } : null,
          pressed ? styles.pressed : null,
        ]
      }}
    >
      <Icon color={color} filled={focused} name={icon} size={22} />
      <Txt color={color} numberOfLines={1} variant="caption">
        {label}
      </Txt>
    </Pressable>
  )
}

/** Opens the window again from the start: the store is opened anew, as at launch. */
function reopenWindow() {
  globalThis.location.reload()
}

/** The window could not open its local store: it says so and shows nothing else, so nothing is written. */
function StoreFailed() {
  const copy = useCopy(DESKTOP_COPY)
  const palette = usePalette()
  return (
    <View style={[styles.failed, { backgroundColor: palette.canvas }]}>
      <View style={styles.failedColumn}>
        <LunkoColorMark size={space[12]} />
        <Txt accessibilityRole="header" align="center" variant="title2">
          {copy.failedTitle}
        </Txt>
        <Txt align="center" tone="secondary" variant="body">
          {copy.failedBody}
        </Txt>
        <Button onPress={reopenWindow} style={styles.failedAction}>
          {copy.tryAgain}
        </Button>
      </View>
    </View>
  )
}

/**
 * The store is there, but Windows no longer opens it for this account (after a Windows password
 * reset): trying again cannot help, so the one way on is to start over on this computer, after a
 * confirmation. A quiet "try again" stays for a failure that only looked like this one.
 */
function StoreSealed() {
  const copy = useCopy(DESKTOP_COPY)
  const palette = usePalette()
  const [asking, setAsking] = useState(false)
  const [working, setWorking] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)

  const startOver = () => {
    setWorking(true)
    setProblem(null)
    startOverOnThisComputer().then(reopenWindow, () => {
      setWorking(false)
      setProblem(copy.sealed.startOverFailed)
    })
  }

  return (
    <View style={[styles.failed, { backgroundColor: palette.canvas }]}>
      <View style={styles.failedColumn}>
        <LunkoColorMark size={space[12]} />
        <Txt accessibilityRole="header" align="center" variant="title2">
          {copy.sealed.title}
        </Txt>
        <Txt align="center" tone="secondary" variant="body">
          {copy.sealed.body}
        </Txt>
        <Button
          onPress={() => {
            setProblem(null)
            setAsking(true)
          }}
          style={styles.failedAction}
        >
          {copy.sealed.startOver}
        </Button>
        <Button kind="ghost" onPress={reopenWindow}>
          {copy.tryAgain}
        </Button>
      </View>
      <Sheet onClose={() => setAsking(false)} open={asking} title={copy.sealed.confirmTitle}>
        <View style={styles.sheetBody}>
          <Txt tone="secondary" variant="body">
            {copy.sealed.confirmBody}
          </Txt>
          {problem ? (
            <Txt color={palette.danger} variant="footnote">
              {problem}
            </Txt>
          ) : null}
          <Button kind="danger" loading={working} onPress={startOver}>
            {copy.sealed.confirm}
          </Button>
          <Button disabled={working} kind="secondary" onPress={() => setAsking(false)}>
            {copy.sealed.cancel}
          </Button>
        </View>
      </Sheet>
    </View>
  )
}

/** Before the window closes, every write so far reaches the disk (for at most a moment). */
function useFlushOnClose() {
  useEffect(() => {
    if (!insideDesktopShell()) return undefined
    let unlisten: (() => void) | null = null
    let gone = false
    getCurrentWindow()
      .onCloseRequested(() => flushLocalStore())
      .then((stop) => {
        if (gone) stop()
        else unlisten = stop
      })
      .catch(() => undefined)
    return () => {
      gone = true
      unlisten?.()
    }
  }, [])
}

const styles = StyleSheet.create({
  failed: { alignItems: 'center', flex: 1, justifyContent: 'center', padding: space[8] },
  failedAction: { alignSelf: 'stretch', marginTop: space[3] },
  failedColumn: { alignItems: 'center', gap: space[3], maxWidth: 520, width: '100%' },
  fill: { flex: 1 },
  item: {
    alignItems: 'center',
    borderRadius: radius.sm,
    gap: space[1],
    justifyContent: 'center',
    minHeight: space.touchTargetMin + space[2],
    paddingHorizontal: space[2],
    paddingVertical: space[2],
  },
  mark: { alignItems: 'center', paddingBottom: space[4] },
  pressed: { opacity: 0.86 },
  sheetBody: { gap: space[3] },
  rail: {
    borderRightWidth: StyleSheet.hairlineWidth,
    gap: space[1],
    minWidth: layout.sideRailWidth,
    paddingHorizontal: space[2],
    paddingVertical: space[4],
  },
  window: { flex: 1, flexDirection: 'row' },
})
