import { useFocusEffect } from 'expo-router'
import { useCallback, useEffect, useState } from 'react'
import { Pressable, StyleSheet, View } from 'react-native'
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated'

import { useCopy } from '@/i18n/language'
import { Icon } from '@/ui/icon'
import { KIT_COPY } from '@/ui/kit-copy'
import { alpha, motion, type, usePalette, veil } from '@/ui/look'
import { Txt, type TextVariant } from '@/ui/text'

// A private amount under the Veil (P-11 (12), B-08): until the person taps it, the screen shows a
// frosted smear of a fixed placeholder — never the real digits, so neither a glance nor a screenshot
// gives the sum away. It clears on a tap and veils itself again when the screen loses focus.

const PLACEHOLDER = '8 888.88'
const SMEAR: readonly (readonly [number, number])[] = [
  [0, 0],
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
  [0.7, 0.7],
  [-0.7, -0.7],
  [0.7, -0.7],
  [-0.7, 0.7],
]

export function VeilAmount({
  color,
  text,
  variant = 'amount',
}: {
  color?: string
  /** The real amount, already formatted ("$1 234.56"). */
  text: string
  variant?: TextVariant
}) {
  const palette = usePalette()
  const copy = useCopy(KIT_COPY)
  const [revealed, setRevealed] = useState(false)
  const clear = useSharedValue(0)

  useFocusEffect(
    useCallback(() => {
      return () => setRevealed(false)
    }, []),
  )
  useEffect(() => {
    clear.value = withTiming(revealed ? 1 : 0, {
      duration: revealed ? motion.duration.veilClear : motion.duration.fast,
    })
  }, [clear, revealed])

  const realStyle = useAnimatedStyle(() => ({ opacity: clear.value }))
  const veilStyle = useAnimatedStyle(() => ({ opacity: 1 - clear.value }))
  const prefix = text.match(/^[^\d-]*/)?.[0] ?? ''
  const placeholder = `${prefix}${PLACEHOLDER}`
  const size = type[variant].size
  const reach = Math.max(2, Math.round(size * 0.09))
  const ink = color ?? palette.text

  return (
    <Pressable
      accessibilityHint={revealed ? copy.hide : copy.reveal}
      accessibilityLabel={revealed ? text : copy.hidden}
      accessibilityRole="button"
      hitSlop={8}
      onPress={() => setRevealed((value) => !value)}
      style={styles.wrap}
    >
      <View>
        {/* Sizing: the wider of the two strings keeps the line from jumping on reveal. */}
        <Txt color="transparent" tabular variant={variant}>
          {text.length > placeholder.length ? text : placeholder}
        </Txt>
        <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, realStyle]}>
          {revealed ? (
            <Txt color={ink} tabular variant={variant}>
              {text}
            </Txt>
          ) : null}
        </Animated.View>
        <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, veilStyle]}>
          {SMEAR.map(([x, y]) => (
            <Txt
              color={alpha(ink, 0.2)}
              key={`${x}:${y}`}
              style={[StyleSheet.absoluteFill, { transform: [{ translateX: x * reach }, { translateY: y * reach }] }]}
              tabular
              variant={variant}
            >
              {placeholder}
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
      <Icon color={palette.text3} name={revealed ? 'eye-slash' : 'eye'} size={Math.min(24, Math.round(size * 0.55))} />
    </Pressable>
  )
}

const styles = StyleSheet.create({
  frost: { borderRadius: 10, marginHorizontal: -6, marginVertical: -2 },
  wrap: { alignItems: 'center', alignSelf: 'flex-start', flexDirection: 'row', gap: 8 },
})
