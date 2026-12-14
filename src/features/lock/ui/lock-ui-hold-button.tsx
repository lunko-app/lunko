import { useState } from 'react'
import { Pressable, StyleSheet, View } from 'react-native'
import Animated, {
  cancelAnimation,
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated'

import { errorHaptic } from '@/ui/haptics'
import { radius, space, usePalette } from '@/ui/look'
import { Txt } from '@/ui/text'

// A button that acts only after a hold: the wipe that cannot be undone. The fill grows while the finger stays;
// letting go early empties it. A screen reader's own long press (double tap and hold) does the same.

const HOLD_MS = 1600

export function LockUiHoldButton({
  disabled = false,
  hint,
  label,
  onDone,
}: {
  disabled?: boolean
  hint: string
  label: string
  onDone: () => void
}) {
  const palette = usePalette()
  const progress = useSharedValue(0)
  const [width, setWidth] = useState(0)
  const fillStyle = useAnimatedStyle(() => ({ width: progress.value * width }))

  function start() {
    progress.set(withTiming(1, { duration: HOLD_MS, easing: Easing.linear }))
  }

  function stop() {
    cancelAnimation(progress)
    progress.set(withTiming(0, { duration: 160 }))
  }

  return (
    <Pressable
      accessibilityHint={hint}
      accessibilityLabel={label}
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      delayLongPress={HOLD_MS}
      disabled={disabled}
      onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
      onLongPress={() => {
        errorHaptic()
        onDone()
      }}
      onPressIn={start}
      onPressOut={stop}
      style={[styles.button, { borderColor: palette.danger, opacity: disabled ? 0.45 : 1 }]}
    >
      <Animated.View style={[styles.fill, { backgroundColor: palette.danger }, fillStyle]} />
      <View style={styles.labels}>
        <Txt align="center" color={palette.danger} variant="bodyStrong">
          {label}
        </Txt>
        <Txt align="center" tone="secondary" variant="footnote">
          {hint}
        </Txt>
      </View>
    </Pressable>
  )
}

const styles = StyleSheet.create({
  button: {
    alignSelf: 'stretch',
    borderRadius: radius.md,
    borderWidth: 1.5,
    minHeight: 64,
    overflow: 'hidden',
    justifyContent: 'center',
  },
  fill: { bottom: 0, left: 0, opacity: 0.18, position: 'absolute', top: 0 },
  labels: { alignItems: 'center', gap: space[1], paddingHorizontal: space[4], paddingVertical: space[3] },
})
