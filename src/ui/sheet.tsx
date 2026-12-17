import { useStore } from '@nanostores/react'
import { type ComponentRef, createContext, type ReactNode, useContext, useEffect, useRef, useState } from 'react'
import { Keyboard, Modal, Pressable, ScrollView, StyleSheet, useWindowDimensions, View } from 'react-native'
import Animated, { Easing, useAnimatedStyle, useSharedValue, withSpring, withTiming } from 'react-native-reanimated'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { openExternal } from '@/core/open-external'
import { copyIn, toUiLanguage, useCopy } from '@/i18n/language'
import { Button } from '@/ui/button'
import { Icon } from '@/ui/icon'
import { KIT_COPY } from '@/ui/kit-copy'
import { layout, type Palette, motion, paletteFor, radius, space, usePalette } from '@/ui/look'
import { $screenLocked } from '@/ui/screen-locked'
import { panelStyle } from '@/ui/surface'
import { Txt } from '@/ui/text'
import { useWideWindow } from '@/ui/wide'

// A sheet from the bottom: a handle, a title, the content and one main
// action. It slides up on a gentle spring and closes on a tap outside or the system back.

const SheetPalette = createContext<Palette | null>(null)

/** The kit's words in a screen's own language (sign-in, before the account keeps one), else in the app's. */
function useKitCopy(language: string | undefined) {
  const shown = useCopy(KIT_COPY)
  return language === undefined ? shown : copyIn(KIT_COPY, toUiLanguage(language))
}

/** Inside a dark sheet, content reads the dark room's palette; elsewhere, the screen's. */
export function useSheetPalette(): Palette {
  const screen = usePalette()
  return useContext(SheetPalette) ?? screen
}

export function Sheet({
  children,
  dark = false,
  language,
  onClose,
  open,
  overLock = false,
  title,
}: {
  children: ReactNode
  /** The dark room of Twilight, whatever the base: the check before signing. */
  dark?: boolean
  /** A screen that speaks a language of its own: sign-in, where the app still speaks the phone's. */
  language?: string
  onClose: () => void
  open: boolean
  /** The lock's own sheet («Forgot your PIN?»): it stays visible above the lock. */
  overLock?: boolean
  title?: string
}) {
  const screen = usePalette()
  const copy = useKitCopy(language)
  // The dark room keeps the theme's accent but sits on Twilight.
  const palette = dark ? paletteFor('twilight', screen.themeName) : screen
  const insets = useSafeAreaInsets()
  const { height } = useWindowDimensions()
  // A wide computer window shows the sheet as a card in the middle, not a strip across the window.
  const wide = useWideWindow()
  const shift = useSharedValue(height)
  const fade = useSharedValue(0)
  const [visible, setVisible] = useState(open)
  // The sheet appears at once and leaves only after it has slid down.
  if (open && !visible) setVisible(true)
  const { covered, onLayout, ref } = useKeyboardLift(visible)
  const screenLocked = useStore($screenLocked)

  useEffect(() => {
    if (open) {
      shift.set(height)
      shift.set(withSpring(0, motion.spring.gentle))
      fade.set(withTiming(1, { duration: motion.duration.base }))
      return undefined
    }
    fade.set(withTiming(0, { duration: motion.duration.fast }))
    shift.set(withTiming(height, { duration: motion.duration.base, easing: Easing.in(Easing.quad) }))
    const timer = setTimeout(() => setVisible(false), motion.duration.base)
    return () => clearTimeout(timer)
  }, [fade, height, open, shift])

  const sheetStyle = useAnimatedStyle(() => ({ transform: [{ translateY: shift.value }] }))
  const scrimStyle = useAnimatedStyle(() => ({ opacity: fade.value }))

  return (
    <Modal
      animationType="none"
      navigationBarTranslucent
      onRequestClose={onClose}
      statusBarTranslucent
      transparent
      visible={visible && (overLock || !screenLocked)}
    >
      <View
        onLayout={onLayout}
        ref={ref}
        style={[styles.root, wide ? styles.rootWide : null, { paddingBottom: covered }]}
      >
        <Animated.View style={[StyleSheet.absoluteFill, { backgroundColor: screen.scrim }, scrimStyle]}>
          <Pressable accessibilityLabel={copy.close} onPress={onClose} style={StyleSheet.absoluteFill} />
        </Animated.View>
        <Animated.View
          accessibilityViewIsModal
          style={[
            styles.sheet,
            wide ? styles.sheetWide : null,
            panelStyle(palette, 3),
            {
              backgroundColor: palette.surface,
              maxHeight: height * 0.92 - covered,
              // Above the keyboard the navigation bar is hidden under it: no room kept for it.
              paddingBottom: (covered > 0 ? 0 : insets.bottom) + space[4],
            },
            sheetStyle,
          ]}
        >
          {wide ? null : <View style={[styles.handle, { backgroundColor: palette.borderStrong }]} />}
          <ScrollView
            bounces={false}
            contentContainerStyle={styles.content}
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
          >
            {title ? (
              <Txt accessibilityRole="header" color={palette.text} variant="title3">
                {title}
              </Txt>
            ) : null}
            <SheetPalette.Provider value={palette}>{children}</SheetPalette.Provider>
          </ScrollView>
        </Animated.View>
      </View>
    </Modal>
  )
}

/**
 * How far the keyboard covers the sheet's window, in points. A sheet is a window of its own with
 * see-through bars, and Android does not resize it for the keyboard, so a field and the button
 * under it would sit behind the keyboard; the sheet rises by the covered part instead. Where the
 * window does resize, nothing is covered and the sheet stays where it is.
 */
function useKeyboardLift(active: boolean) {
  const ref = useRef<ComponentRef<typeof View>>(null)
  const keyboardTop = useRef<number | null>(null)
  const [covered, setCovered] = useState(0)

  function measure() {
    const top = keyboardTop.current
    if (top === null) return
    ref.current?.measureInWindow((_x, y, _width, viewHeight) =>
      setCovered(Math.max(0, Math.round(y + viewHeight - top))),
    )
  }

  useEffect(() => {
    if (!active) return undefined
    const shown = Keyboard.addListener('keyboardDidShow', (event) => {
      keyboardTop.current = event.endCoordinates.screenY
      measure()
    })
    const hidden = Keyboard.addListener('keyboardDidHide', () => {
      keyboardTop.current = null
      setCovered(0)
    })
    return () => {
      shown.remove()
      hidden.remove()
    }
  }, [active])

  return { covered, onLayout: measure, ref }
}

export interface InfoRow {
  label: string
  /** Technical values (an address, a signature) can be selected and copied with a long press. */
  value: string
}

/**
 * The (i) next to a line: one tap, one short human answer. Technical details — an
 * address, a signature — live here, never on the screen itself.
 */
export function InfoButton({
  accessibilityLabel,
  body,
  children,
  closeLabel,
  language,
  link,
  rows,
  size = 20,
  title,
}: {
  accessibilityLabel?: string
  body?: string
  /** What the person taps instead of the (i) icon, such as an attribution mark. */
  children?: ReactNode
  closeLabel?: string
  /** A screen that speaks a language of its own (sign-in): the sheet's shade and button speak it too. */
  language?: string
  link?: { label: string; url: string }
  rows?: InfoRow[]
  size?: number
  title: string
}) {
  const palette = usePalette()
  const copy = useKitCopy(language)
  const [open, setOpen] = useState(false)
  return (
    <>
      <Pressable
        accessibilityLabel={accessibilityLabel ?? title}
        accessibilityRole="button"
        hitSlop={children ? 6 : 14}
        onPress={() => setOpen(true)}
        style={children ? undefined : styles.info}
      >
        {children ?? <Icon color={palette.text3} name="info" size={size} />}
      </Pressable>
      <Sheet language={language} onClose={() => setOpen(false)} open={open} title={title}>
        <InfoBody body={body} link={link} rows={rows} />
        <Button kind="secondary" onPress={() => setOpen(false)}>
          {closeLabel ?? copy.ok}
        </Button>
      </Sheet>
    </>
  )
}

export function InfoBody({
  body,
  link,
  rows,
}: {
  body?: string
  link?: { label: string; url: string }
  rows?: InfoRow[]
}) {
  const palette = useSheetPalette()
  return (
    <View style={styles.infoBody}>
      {body ? (
        <Txt color={palette.text2} variant="body">
          {body}
        </Txt>
      ) : null}
      {rows?.map((row) => (
        <View key={row.label} style={[styles.infoRow, { backgroundColor: palette.sunken }]}>
          <Txt color={palette.text3} variant="footnote">
            {row.label}
          </Txt>
          <Txt color={palette.text} selectable tabular variant="subhead">
            {row.value}
          </Txt>
        </View>
      ))}
      {link ? (
        <Pressable
          accessibilityRole="link"
          hitSlop={8}
          onPress={() => void openExternal(link.url)}
          style={styles.linkRow}
        >
          <Txt color={palette.accentText} variant="subhead">
            {link.label}
          </Txt>
          <Icon color={palette.accentText} name="arrow-square-out" size={16} />
        </Pressable>
      ) : null}
    </View>
  )
}

const styles = StyleSheet.create({
  content: { gap: space[4], paddingHorizontal: space[6], paddingTop: space[2] },
  handle: { alignSelf: 'center', borderRadius: 3, height: 5, marginBottom: space[3], opacity: 0.5, width: 40 },
  info: { alignItems: 'center', height: 24, justifyContent: 'center', width: 24 },
  infoBody: { gap: space[3] },
  infoRow: { borderRadius: radius.sm, gap: 2, padding: space[3] },
  linkRow: { alignItems: 'center', flexDirection: 'row', gap: space[1], minHeight: 32 },
  root: { flex: 1, justifyContent: 'flex-end' },
  rootWide: { alignItems: 'center', justifyContent: 'center', padding: space[8] },
  sheet: {
    borderBottomLeftRadius: 0,
    borderBottomRightRadius: 0,
    borderTopLeftRadius: radius.sheet,
    borderTopRightRadius: radius.sheet,
    paddingTop: space[2],
  },
  // A card in the middle of a wide window: round on every corner, the width of a card.
  sheetWide: {
    borderBottomLeftRadius: radius.sheet,
    borderBottomRightRadius: radius.sheet,
    maxWidth: layout.cardMaxWidth,
    paddingTop: space[4],
    width: '100%',
  },
})
