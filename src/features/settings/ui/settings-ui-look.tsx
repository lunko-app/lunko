import { Pressable, StyleSheet, View } from 'react-native'

import { SETTINGS_COPY } from '@/features/settings/settings-copy'
import { useCopy } from '@/i18n/language'
import { Segmented } from '@/ui/controls'
import { Icon } from '@/ui/icon'
import { type BaseChoice, paletteFor, setBase, setThemeColor, space, THEME_NAMES, useLook } from '@/ui/look'
import { Card, SectionTitle } from '@/ui/surface'
import { Txt } from '@/ui/text'

// The look in the Me tab (B-09 (4), L-05): light or dark base and the theme colour, which paints
// only the accent and the light — never amounts, money buttons, states or risk.

const BASES: BaseChoice[] = ['system', 'daylight', 'twilight']

export function SettingsUiLook() {
  const copy = useCopy(SETTINGS_COPY)
  const { choice, palette } = useLook()
  return (
    <>
      <SectionTitle>{copy.look}</SectionTitle>
      <Card style={styles.card}>
        <Segmented
          items={BASES.map((base) => ({ id: base, label: copy.base[base] }))}
          onSelect={setBase}
          selected={choice.base}
        />
        <Txt tone="secondary" variant="subhead">
          {copy.theme}
        </Txt>
        <View accessibilityRole="radiogroup" style={styles.swatches}>
          {THEME_NAMES.map((name) => {
            const selected = choice.theme === name
            const swatch = paletteFor(palette.base, name)
            return (
              <Pressable
                accessibilityLabel={copy.themes[name]}
                accessibilityRole="radio"
                accessibilityState={{ checked: selected }}
                hitSlop={4}
                key={name}
                onPress={() => setThemeColor(name)}
                style={[
                  styles.swatch,
                  {
                    backgroundColor: swatch.accent,
                    borderColor: selected ? palette.text : 'transparent',
                    boxShadow: selected ? `0px 4px 14px -4px ${swatch.glow}` : undefined,
                  },
                ]}
              >
                {selected ? <Icon color={swatch.onAccent} name="check" size={18} /> : null}
              </Pressable>
            )
          })}
        </View>
      </Card>
    </>
  )
}

const styles = StyleSheet.create({
  card: { gap: space[3] },
  swatch: {
    alignItems: 'center',
    borderRadius: 22,
    borderWidth: 2,
    height: 44,
    justifyContent: 'center',
    width: 44,
  },
  swatches: { flexDirection: 'row', flexWrap: 'wrap', gap: space[3] },
})
