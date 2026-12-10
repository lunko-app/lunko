import { useFocusEffect } from 'expo-router'
import { useCallback, useEffect, useState } from 'react'
import { Pressable, StyleSheet, View } from 'react-native'
import Animated, { LinearTransition, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated'

import { useCopy } from '@/i18n/language'
import { Icon } from '@/ui/icon'
import { KIT_COPY } from '@/ui/kit-copy'
import { alpha, motion, type, usePalette, veil } from '@/ui/look'
import { Txt, type TextVariant } from '@/ui/text'

// A private amount under the Veil (P-11 (12), B-08): until the person taps it, the screen shows a
// frosted smear of a fixed placeholder — never the real digits, so neither a glance nor a screenshot
// gives the sum away. It clears on a tap and veils itself again when the screen loses focus.
//
// While veiled, the amount is not in the view tree at all: no copy of it is kept to size the line
// (Android drew one coloured "transparent"), and the placeholder takes nothing from it, not even the
// sign in front ("< 0.0001 SOL" told of a balance of dust). The veiled line is the same for every
// amount, its width included. Shown, the line takes the amount's own width (a shorter amount's once
// the veil has cleared) and the eye beside it glides there; veiled again, both are back at once.

const PLACEHOLDER = '8 888.88'
// The smear: one copy of the placeholder in the middle, which sizes the veiled line, and these around it.
const AROUND: readonly (readonly [number, number])[] = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
  [0.7, 0.7],
  [-0.7, -0.7],
  [0.7, -0.7],
  [-0.7, 0.7],
]
const GLIDE = LinearTransition.springify()
  .damping(motion.spring.snappy.damping)
  .stiffness(motion.spring.snappy.stiffness)
  .mass(motion.spring.snappy.mass)

export function VeilAmount({
  color,
  onToggle,
  revealed: shared,
  text,
  variant = 'amount',
}: {
  color?: string
  /** With `revealed`: a card shares one Veil, so one tap shows or veils every amount in it. */
  onToggle?: () => void
  /** Set by the card that shares its Veil; the card veils itself again when it loses focus. */
  revealed?: boolean
  /** The real amount, already formatted ("2,9262 SOL"). */
  text: string
  variant?: TextVariant
}) {
  const palette = usePalette()
  const copy = useCopy(KIT_COPY)
  const [own, setOwn] = useState(false)
  const revealed = shared ?? own
  // Shown, a shorter amount keeps the veil's width until the veil has cleared; then the line closes up.
  const [hold, setHold] = useState(false)
  const [veilWidth, setVeilWidth] = useState(0)
  const clear = useSharedValue(0)

  useFocusEffect(
    useCallback(() => {
      return () => setOwn(false)
    }, []),
  )
  useEffect(() => {
    clear.value = withTiming(revealed ? 1 : 0, {
      duration: revealed ? motion.duration.veilClear : motion.duration.fast,
    })
    if (!revealed) return undefined
    const release = setTimeout(() => setHold(false), motion.duration.veilClear)
    return () => clearTimeout(release)
  }, [clear, revealed])

  const realStyle = useAnimatedStyle(() => ({ opacity: clear.value }))
  const veilStyle = useAnimatedStyle(() => ({ opacity: 1 - clear.value }))
  const size = type[variant].size
  const reach = Math.max(2, Math.round(size * 0.09))
  const ink = color ?? palette.text
  const smearInk = alpha(ink, 0.2)

  return (
    <Pressable
      accessibilityHint={revealed ? copy.hide : copy.reveal}
      accessibilityLabel={revealed ? text : copy.hidden}
      accessibilityRole="button"
      hitSlop={8}
      onPress={() => {
        setHold(!revealed)
        if (onToggle) onToggle()
        else setOwn(!revealed)
      }}
      style={styles.wrap}
    >
      <View style={[styles.line, revealed && hold ? { minWidth: veilWidth } : null]}>
        {revealed ? (
          <Animated.View pointerEvents="none" style={realStyle}>
            <Txt color={ink} tabular variant={variant}>
              {text}
            </Txt>
          </Animated.View>
        ) : null}
        {/* Veiled, the smear sizes the line; shown, it lies over the amount while it fades. One line,
            cut at the edge, so it never wraps over a shorter amount. */}
        <Animated.View
          onLayout={revealed ? undefined : (event) => setVeilWidth(event.nativeEvent.layout.width)}
          pointerEvents="none"
          style={[revealed ? StyleSheet.absoluteFill : null, veilStyle]}
        >
          <Txt color={smearInk} ellipsizeMode="clip" numberOfLines={1} tabular variant={variant}>
            {PLACEHOLDER}
          </Txt>
          {AROUND.map(([x, y]) => (
            <Txt
              color={smearInk}
              ellipsizeMode="clip"
              key={`${x}:${y}`}
              numberOfLines={1}
              style={[StyleSheet.absoluteFill, { transform: [{ translateX: x * reach }, { translateY: y * reach }] }]}
              tabular
              variant={variant}
            >
              {PLACEHOLDER}
            </Txt>
          ))}
          <View
            style={[
              StyleSheet.absoluteFill,
              styles.frost,
              { backgroundColor: alpha(palette.sunken, veil.cover.sunkenAlpha * 0.55) },
            ]}
          />
        </Animated.View>
      </View>
      {/* The eye glides when the amount is shown; veiled again, it is back in its place at once. */}
      <Animated.View layout={revealed ? GLIDE : undefined}>
        <Icon
          color={palette.text3}
          name={revealed ? 'eye-slash' : 'eye'}
          size={Math.min(24, Math.round(size * 0.55))}
        />
      </Animated.View>
    </Pressable>
  )
}

const styles = StyleSheet.create({
  frost: { borderRadius: 10, marginHorizontal: -6, marginVertical: -2 },
  // A long amount wraps beside the eye rather than push it off the card.
  line: { flexShrink: 1 },
  wrap: { alignItems: 'center', alignSelf: 'flex-start', flexDirection: 'row', gap: 8 },
})
