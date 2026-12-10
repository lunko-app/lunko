import { Pressable, StyleSheet, View } from 'react-native'

import { Icon } from '@/ui/icon'
import { alpha, radius, space, usePalette } from '@/ui/look'
import { Txt } from '@/ui/text'

// A list where one row is the person's choice: the language at sign-in and in Menu, the currency in Menu.
// Each row says its name and, quieter, a second name; the chosen one takes the theme's accent and a check,
// so colour never says it alone.

export interface Choice {
  key: string
  title: string
  /** The quieter second name beside the title; none when it would repeat it. */
  detail?: string
}

export function ChoiceList({
  choices,
  onSelect,
  selected,
}: {
  choices: readonly Choice[]
  onSelect(key: string): void
  selected: string
}) {
  const palette = usePalette()
  return (
    <View accessibilityRole="radiogroup" style={styles.list}>
      {choices.map(({ detail, key, title }) => {
        const chosen = key === selected
        return (
          <Pressable
            accessibilityLabel={detail ? `${title}, ${detail}` : title}
            accessibilityRole="radio"
            accessibilityState={{ checked: chosen }}
            key={key}
            onPress={() => onSelect(key)}
            style={({ pressed }) => [
              styles.row,
              chosen
                ? { backgroundColor: palette.accentTint, borderColor: alpha(palette.accentFill, 0.5) }
                : { backgroundColor: palette.surface, borderColor: palette.border },
              pressed ? styles.pressed : null,
            ]}
          >
            <Txt color={chosen ? palette.accentText : palette.text} style={styles.name} variant="bodyStrong">
              {title}
            </Txt>
            {detail ? (
              <Txt tone="secondary" variant="subhead">
                {detail}
              </Txt>
            ) : null}
            {chosen ? <Icon color={palette.accentText} name="check" size={20} /> : <View style={styles.checkRoom} />}
          </Pressable>
        )
      })}
    </View>
  )
}

const styles = StyleSheet.create({
  checkRoom: { width: 20 },
  list: { gap: space[2] },
  name: { flex: 1 },
  pressed: { opacity: 0.8 },
  row: {
    alignItems: 'center',
    borderRadius: radius.md,
    borderWidth: 1,
    flexDirection: 'row',
    gap: space[3],
    minHeight: 52,
    paddingHorizontal: space[4],
    paddingVertical: space[3],
  },
})
