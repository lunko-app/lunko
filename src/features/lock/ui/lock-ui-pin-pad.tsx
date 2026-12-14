import { type ReactNode, useEffect, useState } from 'react'
import { Pressable, StyleSheet, View } from 'react-native'
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withSequence,
  withSpring,
  withTiming,
} from 'react-native-reanimated'

import { LOCK_COPY } from '@/features/lock/lock-copy'
import { PIN_LENGTH } from '@/features/lock/util/pin-rules'
import { useCopy } from '@/i18n/language'
import { errorHaptic, tapHaptic } from '@/ui/haptics'
import { Icon, type IconName } from '@/ui/icon'
import { alpha, motion, radius, space, usePalette } from '@/ui/look'
import { Txt } from '@/ui/text'

// The PIN pad: six dots and a keypad of large round keys. A full PIN goes to `onComplete` and the dots
// clear; a wrong PIN shakes the dots once (`shake` grows by one). Every pad looks, moves and answers the
// same, so nothing on screen tells a PIN from the duress PIN.

const KEY_SIZE = 72
const ROWS: readonly (readonly string[])[] = [
  ['1', '2', '3'],
  ['4', '5', '6'],
  ['7', '8', '9'],
]

export function LockUiPinPad({
  busy = false,
  extraKey,
  footer,
  lead,
  line,
  lineTone = 'secondary',
  onComplete,
  shake = 0,
  title,
}: {
  busy?: boolean
  /** The key left of zero: the fingerprint on the lock layer, nothing elsewhere. */
  extraKey?: { icon: IconName; label: string; onPress: () => void }
  footer?: ReactNode
  lead?: string
  /** The line under the dots: tries left, the pause, a refusal. */
  line?: string | null
  lineTone?: 'secondary' | 'danger'
  onComplete: (pin: string) => void
  shake?: number
  title: string
}) {
  const copy = useCopy(LOCK_COPY)
  const palette = usePalette()
  const [digits, setDigits] = useState('')
  const offset = useSharedValue(0)
  const shakeStyle = useAnimatedStyle(() => ({ transform: [{ translateX: offset.value }] }))

  useEffect(() => {
    if (shake === 0) return
    errorHaptic()
    offset.set(
      withSequence(
        withTiming(-10, { duration: motion.duration.instant / 2 }),
        withTiming(10, { duration: motion.duration.instant }),
        withTiming(-6, { duration: motion.duration.instant }),
        withSpring(0, motion.spring.snappy),
      ),
    )
  }, [offset, shake])

  function press(digit: string) {
    if (busy || digits.length >= PIN_LENGTH) return
    tapHaptic()
    const next = digits + digit
    if (next.length < PIN_LENGTH) {
      setDigits(next)
      return
    }
    setDigits('')
    onComplete(next)
  }

  function erase() {
    if (busy || digits.length === 0) return
    tapHaptic()
    setDigits(digits.slice(0, -1))
  }

  return (
    <View style={styles.pad}>
      <View style={styles.heading}>
        <Txt accessibilityRole="header" align="center" variant="title2">
          {title}
        </Txt>
        {lead ? (
          <Txt align="center" tone="secondary" variant="subhead">
            {lead}
          </Txt>
        ) : null}
      </View>
      <Animated.View
        accessibilityLabel={copy.entered(digits.length, PIN_LENGTH)}
        accessibilityLiveRegion="polite"
        accessible
        style={[styles.dots, shakeStyle]}
      >
        {Array.from({ length: PIN_LENGTH }, (_, index) => {
          const filled = index < digits.length
          return (
            <View
              key={index}
              style={[
                styles.dot,
                {
                  backgroundColor: filled ? palette.accent : 'transparent',
                  borderColor: filled ? palette.accent : palette.borderStrong,
                },
              ]}
            />
          )
        })}
      </Animated.View>
      <View style={styles.lineSlot}>
        {line ? (
          <Txt
            accessibilityLiveRegion="assertive"
            align="center"
            color={lineTone === 'danger' ? palette.danger : undefined}
            tone="secondary"
            variant="subhead"
          >
            {line}
          </Txt>
        ) : null}
      </View>
      <View style={styles.keys}>
        {ROWS.map((row) => (
          <View key={row.join('')} style={styles.row}>
            {row.map((digit) => (
              <PadKey disabled={busy} key={digit} label={digit} onPress={() => press(digit)} />
            ))}
          </View>
        ))}
        <View style={styles.row}>
          {extraKey ? (
            <PadKey disabled={busy} icon={extraKey.icon} label={extraKey.label} onPress={extraKey.onPress} quiet />
          ) : (
            <View style={styles.keySpace} />
          )}
          <PadKey disabled={busy} label="0" onPress={() => press('0')} />
          <PadKey
            disabled={busy || digits.length === 0}
            icon="backspace"
            label={copy.eraseDigit}
            onPress={erase}
            quiet
          />
        </View>
      </View>
      {footer ? <View style={styles.footer}>{footer}</View> : null}
    </View>
  )
}

function PadKey({
  disabled,
  icon,
  label,
  onPress,
  quiet = false,
}: {
  disabled: boolean
  icon?: IconName
  label: string
  onPress: () => void
  quiet?: boolean
}) {
  const palette = usePalette()
  const scale = useSharedValue(1)
  const pressStyle = useAnimatedStyle(() => ({ transform: [{ scale: scale.value }] }))
  return (
    <Animated.View style={pressStyle}>
      <Pressable
        accessibilityLabel={label}
        accessibilityRole="button"
        accessibilityState={{ disabled }}
        disabled={disabled}
        onPress={onPress}
        onPressIn={() => scale.set(withSpring(0.92, motion.spring.snappy))}
        onPressOut={() => scale.set(withSpring(1, motion.spring.snappy))}
        style={({ pressed }) => [
          styles.key,
          {
            backgroundColor: quiet
              ? pressed
                ? alpha(palette.text, 0.08)
                : 'transparent'
              : pressed
                ? palette.accentTint
                : palette.surface,
            borderColor: quiet ? 'transparent' : palette.border,
            opacity: disabled ? 0.45 : 1,
          },
        ]}
      >
        {icon ? (
          <Icon color={palette.text} name={icon} size={26} />
        ) : (
          <Txt tabular variant="title2">
            {label}
          </Txt>
        )}
      </Pressable>
    </Animated.View>
  )
}

const styles = StyleSheet.create({
  dot: { borderRadius: radius.pill, borderWidth: 2, height: 14, width: 14 },
  dots: { flexDirection: 'row', gap: space[4], justifyContent: 'center' },
  footer: { alignItems: 'center', gap: space[2] },
  heading: { alignItems: 'center', gap: space[2], paddingHorizontal: space[4] },
  key: {
    alignItems: 'center',
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
    height: KEY_SIZE,
    justifyContent: 'center',
    width: KEY_SIZE,
  },
  keySpace: { height: KEY_SIZE, width: KEY_SIZE },
  keys: { gap: space[4] },
  lineSlot: { justifyContent: 'center', minHeight: 44, paddingHorizontal: space[4] },
  pad: { alignItems: 'center', gap: space[6] },
  row: { flexDirection: 'row', gap: space[8], justifyContent: 'center' },
})
