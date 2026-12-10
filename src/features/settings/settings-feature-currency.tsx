import { useRouter } from 'expo-router'
import { StyleSheet, View } from 'react-native'

import { useReaderLanguage } from '@/features/account/data-access/account-store'
import { onboardingCopy } from '@/features/onboarding/onboarding-copy'
import { SETTINGS_COPY } from '@/features/settings/settings-copy'
import { FIAT_CURRENCIES, FIAT_NAME, fiatLabel } from '@/i18n/currency'
import { chooseCurrency, useCurrency } from '@/i18n/currency-store'
import { useCopy } from '@/i18n/language'
import { IconButton } from '@/ui/button'
import { ChoiceList } from '@/ui/choice-list'
import { space } from '@/ui/look'
import { Screen } from '@/ui/surface'
import { Txt } from '@/ui/text'

// Menu › Currency (G-12, C-139): the list looks like the language list. A tap moves every «≈» at once — My
// money, requests and receipts, the chart, the swap — and the phone keeps the pick after a restart.

const CHOICES = FIAT_CURRENCIES.map((code) => ({ detail: FIAT_NAME[code], key: code, title: fiatLabel(code) }))

export function SettingsFeatureCurrency() {
  const copy = useCopy(SETTINGS_COPY)
  const router = useRouter()
  const language = useReaderLanguage()
  const currency = useCurrency()
  return (
    <Screen
      header={
        <View style={styles.header}>
          <IconButton
            accessibilityLabel={onboardingCopy(language).back}
            icon="caret-left"
            onPress={() => router.back()}
          />
          <Txt accessibilityRole="header" numberOfLines={1} style={styles.title} variant="title2">
            {copy.currency}
          </Txt>
        </View>
      }
    >
      <ChoiceList choices={CHOICES} onSelect={chooseCurrency} selected={currency} />
    </Screen>
  )
}

const styles = StyleSheet.create({
  header: { alignItems: 'center', flexDirection: 'row', gap: space[1], marginLeft: -space[2], paddingTop: space[1] },
  title: { flex: 1 },
})
