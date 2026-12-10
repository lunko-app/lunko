import { useRouter } from 'expo-router'
import { StyleSheet, View } from 'react-native'

import { chooseLanguage, useReaderLanguage } from '@/features/account/data-access/account-store'
import { AccountUiLanguageList } from '@/features/account/ui/account-ui-language-list'
import { onboardingCopy } from '@/features/onboarding/onboarding-copy'
import { SETTINGS_COPY } from '@/features/settings/settings-copy'
import { useCopy } from '@/i18n/language'
import { IconButton } from '@/ui/button'
import { space } from '@/ui/look'
import { InfoButton } from '@/ui/sheet'
import { Screen } from '@/ui/surface'
import { Txt } from '@/ui/text'

// Menu › Language (G-12): the same list as at sign-in. A tap changes at once the language chats are translated into
// and the language the app speaks; the account keeps it, so it stays after a restart. No new sign-in.

export function SettingsFeatureLanguage() {
  const copy = useCopy(SETTINGS_COPY)
  const router = useRouter()
  const language = useReaderLanguage()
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
            {copy.language}
          </Txt>
          <InfoButton body={onboardingCopy(language).languageHint} title={copy.language} />
        </View>
      }
    >
      <AccountUiLanguageList
        onSelect={(code) => void chooseLanguage(code).catch(() => undefined)}
        selected={language}
      />
    </Screen>
  )
}

const styles = StyleSheet.create({
  header: { alignItems: 'center', flexDirection: 'row', gap: space[1], marginLeft: -space[2], paddingTop: space[1] },
  title: { flex: 1 },
})
