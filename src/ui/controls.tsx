import { useEffect } from 'react'
import { Platform, Pressable, ScrollView, StyleSheet, View } from 'react-native'
import Animated, { useAnimatedStyle, useSharedValue, withSpring, withTiming } from 'react-native-reanimated'

import { Icon, type IconName } from '@/ui/icon'
import { alpha, motion, radius, space, usePalette } from '@/ui/look'
import { Txt } from '@/ui/text'

// Chips, a segmented control and a switch. Selection takes the theme's accent; a state is never
// told by colour alone: a selected chip also gets a check, a switch moves its knob.

export function Chip({
  icon,
  label,
  onPress,
  selected = false,
}: {
  icon?: IconName
  label: string
  onPress?: () => void
  selected?: boolean
}) {
  const palette = usePalette()
  const content = (
    <>
      {selected ? (
        <Icon color={palette.accentText} name="check" size={14} />
      ) : icon ? (
        <Icon color={palette.text2} name={icon} size={16} />
      ) : null}
      <Txt color={selected ? palette.accentText : palette.text2} variant="subhead">
        {label}
      </Txt>
    </>
  )
  const look = [
    styles.chip,
    selected
      ? { backgroundColor: palette.accentTint, borderColor: alpha(palette.accentFill, 0.5) }
      : { backgroundColor: palette.surface, borderColor: palette.border },
  ]
  if (!onPress) return <View style={look}>{content}</View>
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected }}
      hitSlop={6}
      onPress={onPress}
      style={({ pressed }) => [look, pressed ? { opacity: 0.8 } : null]}
    >
      {content}
    </Pressable>
  )
}

/** A row of chips that scrolls sideways when it does not fit. */
export function ChipRow<T extends string>({
  items,
  onSelect,
  selected,
}: {
  items: { id: T; label: string; icon?: IconName }[]
  onSelect: (id: T) => void
  selected: T
}) {
  const chips = items.map((item) => (
    <Chip
      icon={item.icon}
      key={item.id}
      label={item.label}
      onPress={() => onSelect(item.id)}
      selected={item.id === selected}
    />
  ))
  // A computer has no swipe: every chip stays in sight, and a narrow row wraps to a second line.
  if (Platform.OS === 'web') return <View style={styles.chipWrap}>{chips}</View>
  return (
    <ScrollView
      contentContainerStyle={styles.chipRow}
      horizontal
      showsHorizontalScrollIndicator={false}
      style={styles.chipScroll}
    >
      {chips}
    </ScrollView>
  )
}

/** Two to four options in one well; the chosen one sits on a raised pill (the swap screen's "Tokens · Stocks"). */
export function Segmented<T extends string>({
  items,
  onSelect,
  selected,
}: {
  items: { id: T; label: string }[]
  onSelect: (id: T) => void
  selected: T
}) {
  const palette = usePalette()
  return (
    <View accessibilityRole="tablist" style={[styles.segmented, { backgroundColor: palette.sunken }]}>
      {items.map((item) => {
        const active = item.id === selected
        return (
          <Pressable
            accessibilityRole="tab"
            accessibilityState={{ selected: active }}
            key={item.id}
            onPress={() => onSelect(item.id)}
            style={[
              styles.segment,
              active
                ? {
                    backgroundColor: palette.dark ? palette.raised : palette.surface,
                    boxShadow: palette.dark ? undefined : '0px 1px 3px 0px #4C2FA014',
                  }
                : null,
            ]}
          >
            {/* A long label with large text shrinks to fit its segment rather than lose its end to "…". */}
            <Txt
              adjustsFontSizeToFit
              numberOfLines={1}
              tone={active ? 'primary' : 'secondary'}
              variant={active ? 'callout' : 'subhead'}
            >
              {item.label}
            </Txt>
          </Pressable>
        )
      })}
    </View>
  )
}

const TRACK_WIDTH = 52
const TRACK_HEIGHT = 32
const KNOB = 24

/** A switch: the knob moves and the track takes the accent when on. */
export function Toggle({
  accessibilityLabel,
  disabled = false,
  onChange,
  value,
}: {
  accessibilityLabel: string
  disabled?: boolean
  onChange: (value: boolean) => void
  value: boolean
}) {
  const palette = usePalette()
  const position = useSharedValue(value ? 1 : 0)
  useEffect(() => {
    position.value = withSpring(value ? 1 : 0, motion.spring.snappy)
  }, [position, value])
  const knobStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: 4 + position.value * (TRACK_WIDTH - KNOB - 8) }],
  }))
  const trackStyle = useAnimatedStyle(() => ({
    opacity: withTiming(disabled ? 0.45 : 1, { duration: motion.duration.fast }),
  }))

  return (
    <Pressable
      accessibilityLabel={accessibilityLabel}
      accessibilityRole="switch"
      accessibilityState={{ checked: value, disabled }}
      disabled={disabled}
      hitSlop={8}
      onPress={() => onChange(!value)}
    >
      <Animated.View
        style={[
          styles.track,
          { backgroundColor: value ? palette.accent : palette.dark ? palette.raised : palette.sunken },
          { borderColor: value ? palette.accent : palette.border },
          trackStyle,
        ]}
      >
        <Animated.View
          style={[styles.knob, { backgroundColor: value ? palette.onAccent : palette.text3 }, knobStyle]}
        />
      </Animated.View>
    </Pressable>
  )
}

const styles = StyleSheet.create({
  chip: {
    alignItems: 'center',
    borderRadius: radius.pill,
    borderWidth: 1,
    flexDirection: 'row',
    gap: space[1] + 2,
    minHeight: 40,
    paddingHorizontal: space[4],
  },
  chipRow: { gap: space[2], paddingHorizontal: space.screenGutter },
  chipScroll: { flexGrow: 0, marginHorizontal: -space.screenGutter },
  chipWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: space[2] },
  knob: { borderRadius: KNOB / 2, height: KNOB, width: KNOB },
  segment: {
    alignItems: 'center',
    borderRadius: radius.sm - 2,
    flex: 1,
    justifyContent: 'center',
    minHeight: 44,
    paddingHorizontal: space[2],
  },
  segmented: { borderRadius: radius.sm + 2, flexDirection: 'row', gap: space[1], padding: space[1] },
  track: {
    borderRadius: TRACK_HEIGHT / 2,
    borderWidth: 1,
    height: TRACK_HEIGHT,
    justifyContent: 'center',
    width: TRACK_WIDTH,
  },
})
