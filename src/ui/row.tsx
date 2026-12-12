import type { ReactNode } from 'react'
import { Pressable, StyleSheet, View } from 'react-native'

import { Icon } from '@/ui/icon'
import { space, usePalette } from '@/ui/look'
import { MessageTxt, Txt, useLargeText } from '@/ui/text'

// A list row (chats, settings, assets): a leading avatar or icon, a title with an optional line
// under it, and a trailing value, switch or chevron. The whole row is one 48 dp+ target.

export function Row({
  accessibilityHint,
  accessibilityLabel,
  chevron = false,
  leading,
  messagePreview = false,
  onLongPress,
  onPress,
  subtitle,
  subtitleColor,
  subtitleLines,
  title,
  titleAccessory,
  titleLines = 1,
  trailing,
}: {
  accessibilityHint?: string
  accessibilityLabel?: string
  chevron?: boolean
  leading?: ReactNode
  /** Scales the subtitle with My LUNKO's message size & weight (chat list rows only, MY_LUNKO §37). */
  messagePreview?: boolean
  onLongPress?: () => void
  onPress?: () => void
  subtitle?: string
  subtitleColor?: string
  /** A line that must be read whole (the bot's server line, H-03) may take two lines. With large
   *  text set on the phone every line under a title may take two. 0: as many lines as it needs, never
   *  cut (the Menu, where large text must not lose a word). */
  subtitleLines?: number
  title: string
  /** A small mark right after the title, such as the demo-bot pill. */
  titleAccessory?: ReactNode
  /** An action in a menu sheet or a Menu row may take two lines rather than lose its end to "…" in a
   *  longer language or with large text. */
  titleLines?: number
  trailing?: ReactNode
}) {
  const palette = usePalette()
  const largeText = useLargeText()
  const lines = subtitleLines ?? (largeText ? 2 : 1)
  const content = (
    <>
      {leading}
      <View style={styles.text}>
        <View style={styles.titleLine}>
          <Txt numberOfLines={titleLines} style={styles.title} variant="bodyStrong">
            {title}
          </Txt>
          {titleAccessory}
        </View>
        {subtitle ? (
          messagePreview ? (
            <MessageTxt color={subtitleColor ?? palette.text2} numberOfLines={lines} variant="subhead">
              {subtitle}
            </MessageTxt>
          ) : (
            <Txt color={subtitleColor ?? palette.text2} numberOfLines={lines} variant="subhead">
              {subtitle}
            </Txt>
          )
        ) : null}
      </View>
      {trailing}
      {chevron ? <Icon color={palette.text3} name="caret-right" size={18} /> : null}
    </>
  )
  if (!onPress && !onLongPress) {
    return (
      <View accessibilityLabel={accessibilityLabel} accessible={Boolean(accessibilityLabel)} style={styles.row}>
        {content}
      </View>
    )
  }
  return (
    <Pressable
      accessibilityHint={accessibilityHint}
      accessibilityLabel={accessibilityLabel}
      accessibilityRole="button"
      onLongPress={onLongPress}
      onPress={onPress}
      style={({ pressed }) => [styles.row, styles.pressable, pressed ? { backgroundColor: palette.sunken } : null]}
    >
      {content}
    </Pressable>
  )
}

const styles = StyleSheet.create({
  pressable: { borderRadius: 12, marginHorizontal: -space[2], paddingHorizontal: space[2] },
  row: { alignItems: 'center', flexDirection: 'row', gap: space[3], minHeight: 56, paddingVertical: space[2] },
  text: { flex: 1, gap: 2 },
  title: { flexShrink: 1 },
  titleLine: { alignItems: 'center', flexDirection: 'row', gap: space[2] },
})
