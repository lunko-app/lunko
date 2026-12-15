import type { ReactNode } from 'react'
import {
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  useWindowDimensions,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import Svg, { Defs, RadialGradient, Rect, Stop } from 'react-native-svg'

import { useBarFoldOnScroll } from '@/ui/bar-fold'
import { alpha, type Palette, radius, shadow, space, useChromeInsets, usePalette, veil } from '@/ui/look'
import { Txt } from '@/ui/text'

// Surfaces of the Veil: calm panels whose edges glow instead of hairlines, one soft light
// from a top corner of the screen in the theme's colour, and nothing black or bare white.

/** The panel look: a white card with a soft violet shadow in Daylight, a lit edge in Twilight. */
export function panelStyle(palette: Palette, level: 1 | 2 | 3 = 2): ViewStyle {
  if (palette.dark) {
    return {
      backgroundColor: palette.surface,
      borderColor: alpha(palette.glow, veil.edge.rimAlpha),
      borderTopColor: alpha(palette.text, veil.edge.lightAlpha + veil.edge.rimAlpha),
      borderWidth: 1,
      boxShadow: `0px 0px ${veil.edge.glowBlur}px ${veil.edge.glowSpread}px ${alpha(palette.glow, veil.edge.glowAlpha)}`,
    }
  }
  const s = shadow.daylight[level]
  return {
    backgroundColor: palette.surface,
    borderColor: palette.border,
    borderWidth: 1,
    boxShadow: `${s.x}px ${s.y}px ${s.blur}px ${s.spread}px ${s.color}`,
  }
}

export function Card({
  children,
  level = 2,
  onPress,
  padded = true,
  style,
  accessibilityLabel,
}: {
  children: ReactNode
  level?: 1 | 2 | 3
  onPress?: () => void
  padded?: boolean
  style?: StyleProp<ViewStyle>
  accessibilityLabel?: string
}) {
  const palette = usePalette()
  const look: StyleProp<ViewStyle> = [
    panelStyle(palette, level),
    { borderRadius: radius.card, padding: padded ? space.cardPadding : 0 },
    style,
  ]
  if (!onPress) return <View style={look}>{children}</View>
  return (
    <Pressable
      accessibilityLabel={accessibilityLabel}
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => [look, pressed ? { opacity: 0.86 } : null]}
    >
      {children}
    </Pressable>
  )
}

/** A quiet well inside a card: grouped facts, a hint, a field. */
export function Well({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  const palette = usePalette()
  return (
    <View style={[{ backgroundColor: palette.sunken, borderRadius: radius.sm, padding: space[3] }, style]}>
      {children}
    </View>
  )
}

/** The one soft light of a screen: the theme's tint as a radial glow from the top corner. */
export function VeilLight({ corner = 'right' }: { corner?: 'left' | 'right' }) {
  const palette = usePalette()
  const { width, height } = useWindowDimensions()
  const lightHeight = Math.min(height * 0.55, (veil.light.height / veil.light.width) * width * 1.6)
  const strength = palette.dark ? veil.light.alpha : veil.light.alpha * 0.6
  return (
    <View pointerEvents="none" style={[StyleSheet.absoluteFill, { height: lightHeight }]}>
      <Svg height={lightHeight} width={width}>
        <Defs>
          <RadialGradient cx={corner === 'right' ? '92%' : '8%'} cy="0%" id="veil-light" rx="85%" ry="100%">
            <Stop offset="0" stopColor={palette.accentTint} stopOpacity={strength} />
            <Stop offset="1" stopColor={palette.accentTint} stopOpacity={0} />
          </RadialGradient>
        </Defs>
        <Rect fill="url(#veil-light)" height={lightHeight} width={width} x={0} y={0} />
      </Svg>
    </View>
  )
}

/**
 * A tab or page screen: canvas, the soft light, a large title and a scrolling column with the
 * screen gutter. `header` replaces the large title when a screen draws its own top.
 */
export function Screen({
  accessory,
  children,
  contentStyle,
  header,
  ignoreTopChrome = false,
  onRefresh,
  refreshing = false,
  scroll = true,
  title,
  veilLight = true,
}: {
  accessory?: ReactNode
  children: ReactNode
  contentStyle?: StyleProp<ViewStyle>
  header?: ReactNode
  /** Sub-screens pushed inside a stack always keep their own status-bar top inset. */
  ignoreTopChrome?: boolean
  onRefresh?: () => void
  refreshing?: boolean
  scroll?: boolean
  title?: string
  /** Money and Swap sit on a clean surface without theme light. */
  veilLight?: boolean
}) {
  const palette = usePalette()
  const insets = useSafeAreaInsets()
  const chrome = useChromeInsets()
  // In «Hides» a tab screen's list folds the bar on the way down and brings it back on the way up.
  const onScroll = useBarFoldOnScroll()
  const topPadding =
    (!ignoreTopChrome && chrome.topConsumed ? 0 : insets.top) + (!ignoreTopChrome ? chrome.topOverlay : 0)
  const bottomPadding = space[8] + (!ignoreTopChrome ? chrome.bottomOverlay : 0)
  const top = (
    <>
      {header ??
        (title ? (
          <View style={styles.titleRow}>
            <Txt
              accessibilityRole="header"
              adjustsFontSizeToFit
              minimumFontScale={0.72}
              numberOfLines={1}
              style={styles.title}
              variant="title1"
            >
              {title}
            </Txt>
            {accessory}
          </View>
        ) : null)}
    </>
  )

  return (
    <View style={[styles.screen, { backgroundColor: palette.canvas, paddingTop: topPadding }]}>
      {veilLight ? <VeilLight /> : null}
      {scroll ? (
        <ScrollView
          contentContainerStyle={[styles.content, { paddingBottom: bottomPadding }, contentStyle]}
          keyboardShouldPersistTaps="handled"
          onScroll={onScroll}
          refreshControl={
            onRefresh ? (
              <RefreshControl
                colors={[palette.accent]}
                onRefresh={onRefresh}
                progressBackgroundColor={palette.surface}
                refreshing={refreshing}
              />
            ) : undefined
          }
          scrollEventThrottle={16}
          showsVerticalScrollIndicator={false}
        >
          {top}
          {children}
        </ScrollView>
      ) : (
        <View style={[styles.content, styles.fill, contentStyle]}>
          {top}
          {children}
        </View>
      )}
    </View>
  )
}

/** A section title inside a screen, with an optional action or (i) on the right. */
export function SectionTitle({ accessory, children }: { accessory?: ReactNode; children: string }) {
  return (
    <View style={styles.sectionRow}>
      <Txt accessibilityRole="header" style={styles.fill} tone="secondary" variant="subhead">
        {children}
      </Txt>
      {accessory}
    </View>
  )
}

const styles = StyleSheet.create({
  content: { gap: space[4], paddingBottom: space[8], paddingHorizontal: space.screenGutter },
  fill: { flex: 1 },
  screen: { flex: 1 },
  sectionRow: { alignItems: 'center', flexDirection: 'row', gap: space[2], marginTop: space[2] },
  title: { flex: 1 },
  titleRow: { alignItems: 'center', flexDirection: 'row', gap: space[3], paddingTop: space[3] },
})
