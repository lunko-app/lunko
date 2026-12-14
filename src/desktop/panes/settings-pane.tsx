import { StyleSheet, View } from 'react-native'

import { chooseDeviceLanguage } from '@/desktop/device-language'
import { SETTINGS_COPY } from '@/features/settings/settings-copy'
import { SettingsUiLook } from '@/features/settings/ui/settings-ui-look'
import { FIAT_CURRENCIES, FIAT_NAME, fiatLabel } from '@/i18n/currency'
import { chooseCurrency, useCurrency } from '@/i18n/currency-store'
import { isUiLanguage, OWN_NAME, UI_LANGUAGES, useCopy, useUiLanguage } from '@/i18n/language'
import { ChoiceList } from '@/ui/choice-list'
import { space } from '@/ui/look'
import { Screen, SectionTitle } from '@/ui/surface'
import { Txt } from '@/ui/text'
import { useWideWindow } from '@/ui/wide'

// Menu on a computer: the look, the currency of every «≈» and the language the app speaks — the
// phone's own pickers. A wide window puts the language list beside the rest.

const LANGUAGES = UI_LANGUAGES.map((code) => ({ key: code, title: OWN_NAME[code] }))
const CURRENCIES = FIAT_CURRENCIES.map((code) => ({ detail: FIAT_NAME[code], key: code, title: fiatLabel(code) }))

export default function SettingsPane() {
  const copy = useCopy(SETTINGS_COPY)
  const language = useUiLanguage()
  const currency = useCurrency()
  const wide = useWideWindow()

  return (
    <Screen
      header={
        <View style={styles.header}>
          <Txt accessibilityRole="header" numberOfLines={1} variant="title2">
            {copy.tabs.menu}
          </Txt>
        </View>
      }
    >
      <View style={wide ? styles.columns : styles.stack}>
        <View style={styles.section}>
          <SettingsUiLook />
          <SectionTitle>{copy.currency}</SectionTitle>
          <ChoiceList choices={CURRENCIES} onSelect={chooseCurrency} selected={currency} />
        </View>
        <View style={styles.section}>
          <SectionTitle>{copy.language}</SectionTitle>
          <ChoiceList
            choices={LANGUAGES}
            onSelect={(code) => {
              if (isUiLanguage(code)) chooseDeviceLanguage(code)
            }}
            selected={language}
          />
        </View>
      </View>
    </Screen>
  )
}

const styles = StyleSheet.create({
  columns: { alignItems: 'flex-start', flexDirection: 'row', gap: space.sectionGap },
  // The same header row as the Market's and Saved's, so titles line up from place to place.
  header: {
    alignItems: 'center',
    flexDirection: 'row',
    minHeight: space.touchTargetMin + space[2],
    paddingTop: space[2],
  },
  section: { flex: 1, gap: space[3] },
  stack: { gap: space.sectionGap },
})
