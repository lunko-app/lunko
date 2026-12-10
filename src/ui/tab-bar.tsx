import { useSegments } from 'expo-router'
import type { BottomTabBarProps } from 'expo-router/js-tabs'
import { useEffect, useState } from 'react'
import { Keyboard, Pressable, StyleSheet, View } from 'react-native'
import Animated, { useAnimatedStyle, useSharedValue, withSpring, withTiming } from 'react-native-reanimated'

import { alpha, layout, motion, type Palette, radius, space, usePalette } from '@/ui/look'
import { Txt } from '@/ui/text'

// The tab bar (P-03, B-08): four equal tabs and no button in the middle. The active tab gets a
// filled icon on a tint pill with a soft glow and a coloured label; the others stay quiet. A
// feature the person switched off has no tab at all (P-14), so the bar only draws what it gets.
// It shows on the tabs' own screens only; a chat or an asset opened from a tab takes the full height.

function useKeyboardShown(): boolean {
  const [shown, setShown] = useState(false)
  useEffect(() => {
    const show = Keyboard.addListener('keyboardDidShow', () => setShown(true))
    const hide = Keyboard.addListener('keyboardDidHide', () => setShown(false))
    return () => {
      show.remove()
      hide.remove()
    }
  }, [])
  return shown
}

function barLook(palette: Palette) {
  if (palette.dark) {
    return {
      backgroundColor: palette.surface,
      borderTopColor: alpha(palette.text, 0.09),
      boxShadow: `0px -8px 28px -12px ${alpha(palette.glow, 0.35)}`,
    }
  }
  return {
    backgroundColor: palette.surface,
    borderTopColor: palette.border,
    boxShadow: '0px -6px 20px -10px #4C2FA024',
  }
}

export function TabBar({ descriptors, emitter, insets, navigateToTab, state }: BottomTabBarProps) {
  const palette = usePalette()
  const keyboardShown = useKeyboardShown()
  const segments = useSegments()
  const focusedOptions = descriptors[state.routes[state.index].key].options
  const hiddenByScreen = StyleSheet.flatten(focusedOptions.tabBarStyle)?.display === 'none'
  // A screen opened inside a tab (a chat, an asset, a swap) takes the whole height.
  const nested = segments.length > 1
  if (hiddenByScreen || keyboardShown || nested) return null

  return (
    <View role="tablist" style={[styles.bar, barLook(palette), { paddingBottom: insets.bottom }]}>
      {state.routes.map((route, index) => {
        const { options } = descriptors[route.key]
        const focused = index === state.index
        const label = typeof options.title === 'string' ? options.title : route.name
        return (
          <TabItem
            badge={options.tabBarBadge}
            focused={focused}
            icon={options.tabBarIcon}
            key={route.key}
            label={label}
            onPress={() => {
              const event = emitter.emit({ canPreventDefault: true, target: route.key, type: 'tabPress' })
              if (!focused && !event.defaultPrevented) navigateToTab(route.key)
            }}
          />
        )
      })}
    </View>
  )
}

type TabIcon = NonNullable<BottomTabBarProps['descriptors'][string]['options']['tabBarIcon']>

function TabItem({
  badge,
  focused,
  icon,
  label,
  onPress,
}: {
  badge?: string | number
  focused: boolean
  icon?: TabIcon
  label: string
  onPress: () => void
}) {
  const palette = usePalette()
  const lit = useSharedValue(focused ? 1 : 0)
  useEffect(() => {
    lit.value = focused ? withSpring(1, motion.spring.snappy) : withTiming(0, { duration: motion.duration.fast })
  }, [focused, lit])
  const pillStyle = useAnimatedStyle(() => ({
    opacity: lit.value,
    transform: [{ scaleX: 0.6 + 0.4 * lit.value }],
  }))
  const color = focused ? palette.accentText : palette.text2

  return (
    <Pressable
      accessibilityLabel={label}
      accessibilityRole="tab"
      accessibilityState={{ selected: focused }}
      onPress={onPress}
      style={styles.item}
    >
      <View style={styles.iconBox}>
        <Animated.View
          style={[
            styles.pill,
            {
              backgroundColor: palette.accentTint,
              boxShadow: `0px 4px 16px -6px ${alpha(palette.glow, palette.dark ? 0.7 : 0.45)}`,
            },
            pillStyle,
          ]}
        />
        {icon ? icon({ color, focused, size: 24 }) : null}
        {badge !== undefined ? (
          <View style={[styles.badge, { backgroundColor: palette.danger, borderColor: palette.surface }]}>
            <Txt color={palette.onDanger} style={styles.badgeText} variant="caption">
              {String(badge)}
            </Txt>
          </View>
        ) : null}
      </View>
      {/* A longer word with large text ("Conversas") shrinks to fit its tab rather than lose its end. */}
      <Txt adjustsFontSizeToFit color={color} numberOfLines={1} variant="caption">
        {label}
      </Txt>
    </Pressable>
  )
}

const styles = StyleSheet.create({
  badge: {
    alignItems: 'center',
    borderRadius: radius.pill,
    borderWidth: 2,
    height: 20,
    justifyContent: 'center',
    minWidth: 20,
    paddingHorizontal: 4,
    position: 'absolute',
    right: 4,
    top: -4,
  },
  badgeText: { fontSize: 11, lineHeight: 13 },
  bar: {
    borderTopWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    minHeight: layout.tabBarHeight,
    paddingHorizontal: space[2],
    paddingTop: space[2],
  },
  iconBox: { alignItems: 'center', height: 32, justifyContent: 'center', width: 64 },
  item: { alignItems: 'center', flex: 1, gap: 2, minHeight: 56 },
  pill: { borderRadius: radius.pill, height: 32, position: 'absolute', width: 60 },
})
