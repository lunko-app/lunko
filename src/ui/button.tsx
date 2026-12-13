import type { ReactNode } from 'react'
import { ActivityIndicator, Pressable, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native'
import Animated, { useAnimatedStyle, useSharedValue, withSpring } from 'react-native-reanimated'

import { Icon, type IconName } from '@/ui/icon'
import { alpha, motion, radius, space, usePalette } from '@/ui/look'
import { Txt } from '@/ui/text'

// Buttons: the main non-money action takes the theme's accent, a money
// action takes the money colour that no theme changes. Height ≥ 48, radius 14, a small press.

export type ButtonKind = 'primary' | 'money' | 'secondary' | 'ghost' | 'danger'

const AnimatedPressable = Animated.createAnimatedComponent(Pressable)

export function Button({
  accessibilityHint,
  accessibilityLabel,
  children,
  disabled = false,
  icon,
  kind = 'primary',
  loading = false,
  onPress,
  size = 'large',
  style,
  wrap = false,
}: {
  accessibilityHint?: string
  accessibilityLabel?: string
  children: string
  disabled?: boolean
  icon?: IconName
  kind?: ButtonKind
  loading?: boolean
  onPress?: () => void
  size?: 'large' | 'small'
  style?: StyleProp<ViewStyle>
  /** The label takes more lines instead of ending in "…": a row of actions whose labels must stay whole. */
  wrap?: boolean
}) {
  const palette = usePalette()
  const scale = useSharedValue(1)
  const pressStyle = useAnimatedStyle(() => ({ transform: [{ scale: scale.value }] }))

  const look = {
    danger: { bg: palette.danger, fg: palette.onDanger, border: palette.danger },
    ghost: { bg: 'transparent', fg: palette.accentText, border: 'transparent' },
    money: { bg: palette.money, fg: palette.onMoney, border: palette.money },
    primary: { bg: palette.accent, fg: palette.onAccent, border: palette.accent },
    secondary: { bg: palette.surface, fg: palette.text, border: palette.borderStrong },
  }[kind]
  const inactive = disabled || loading
  const glow =
    (kind === 'primary' || kind === 'money') && !inactive
      ? { boxShadow: `0px 6px 18px -6px ${alpha(kind === 'money' ? palette.money : palette.glow, 0.55)}` }
      : null

  return (
    <AnimatedPressable
      accessibilityHint={accessibilityHint}
      accessibilityLabel={accessibilityLabel ?? children}
      accessibilityRole="button"
      accessibilityState={{ busy: loading, disabled: inactive }}
      disabled={inactive}
      onPress={onPress}
      onPressIn={() => scale.set(withSpring(0.97, motion.spring.snappy))}
      onPressOut={() => scale.set(withSpring(1, motion.spring.snappy))}
      style={[
        styles.base,
        size === 'small' ? styles.small : styles.large,
        { backgroundColor: look.bg, borderColor: look.border, opacity: disabled ? 0.45 : 1 },
        glow,
        pressStyle,
        style,
      ]}
    >
      {loading ? (
        <ActivityIndicator color={look.fg} />
      ) : (
        <View style={styles.inner}>
          {icon ? <Icon color={look.fg} name={icon} size={size === 'small' ? 18 : 22} /> : null}
          <Txt
            adjustsFontSizeToFit={size === 'large' && !wrap}
            color={look.fg}
            minimumFontScale={size === 'large' && !wrap ? 0.84 : undefined}
            numberOfLines={wrap ? undefined : 1}
            style={wrap ? styles.wrapLabel : size === 'large' ? styles.label : undefined}
            variant={size === 'small' ? 'subhead' : 'bodyStrong'}
          >
            {children}
          </Txt>
        </View>
      )}
    </AnimatedPressable>
  )
}

/** A round icon button with a 48 dp target: back, close, search, swap direction. */
export function IconButton({
  accessibilityLabel,
  color,
  disabled = false,
  icon,
  onPress,
  tinted = false,
}: {
  accessibilityLabel: string
  color?: string
  disabled?: boolean
  icon: IconName
  onPress: () => void
  tinted?: boolean
}) {
  const palette = usePalette()
  return (
    <Pressable
      accessibilityLabel={accessibilityLabel}
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      disabled={disabled}
      hitSlop={4}
      onPress={onPress}
      style={({ pressed }) => [
        styles.iconButton,
        tinted ? { backgroundColor: palette.accentTint } : null,
        disabled ? { opacity: 0.35 } : pressed ? { backgroundColor: palette.sunken } : null,
      ]}
    >
      <Icon color={color ?? (tinted ? palette.accentText : palette.text2)} name={icon} size={22} />
    </Pressable>
  )
}

/** A text link in the theme's accent, for a secondary action next to words. */
export function LinkText({
  children,
  onPress,
  trailing,
}: {
  children: string
  onPress: () => void
  trailing?: ReactNode
}) {
  return (
    <Pressable accessibilityRole="link" hitSlop={10} onPress={onPress} style={styles.link}>
      <Txt tone="accent" variant="subhead">
        {children}
      </Txt>
      {trailing}
    </Pressable>
  )
}

const styles = StyleSheet.create({
  base: { alignItems: 'center', borderRadius: radius.button, borderWidth: 1, justifyContent: 'center' },
  iconButton: { alignItems: 'center', borderRadius: radius.pill, height: 48, justifyContent: 'center', width: 48 },
  inner: { alignItems: 'center', flexDirection: 'row', gap: space[2] },
  label: { flexShrink: 1 },
  large: { minHeight: 52, paddingHorizontal: space[6] },
  link: { alignItems: 'center', flexDirection: 'row', gap: space[1], minHeight: 32 },
  small: { minHeight: 40, paddingHorizontal: space[4] },
  wrapLabel: { flexShrink: 1, textAlign: 'center' },
})
