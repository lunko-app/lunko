import { Pressable, StyleSheet, View } from 'react-native'

import { languageName, languageOwnName, signInLanguages } from '@/features/chats/util/reader-language'
import { Icon } from '@/ui/icon'
import { alpha, radius, space, usePalette } from '@/ui/look'
import { Txt } from '@/ui/text'

// The languages a person reads in (P-02, G-12): sign-in asks for one, Menu changes it. Each in its own name, with the
// English name beside it; the chosen one takes the theme's accent and a check, so colour never says it alone.

export function AccountUiLanguageList({ onSelect, selected }: { onSelect(code: string): void; selected: string }) {
  const palette = usePalette()
  return (
    <View accessibilityRole="radiogroup" style={styles.list}>
      {signInLanguages().map((code) => {
        const chosen = code === selected
        const ownName = languageOwnName(code)
        const englishName = languageName(code)
        return (
          <Pressable
            accessibilityLabel={ownName === englishName ? ownName : `${ownName}, ${englishName}`}
            accessibilityRole="radio"
            accessibilityState={{ checked: chosen }}
            key={code}
            onPress={() => onSelect(code)}
            style={({ pressed }) => [
              styles.row,
              chosen
                ? { backgroundColor: palette.accentTint, borderColor: alpha(palette.accentFill, 0.5) }
                : { backgroundColor: palette.surface, borderColor: palette.border },
              pressed ? styles.pressed : null,
            ]}
          >
            <Txt color={chosen ? palette.accentText : palette.text} style={styles.name} variant="bodyStrong">
              {ownName}
            </Txt>
            {ownName === englishName ? null : (
              <Txt tone="secondary" variant="subhead">
                {englishName}
              </Txt>
            )}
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
