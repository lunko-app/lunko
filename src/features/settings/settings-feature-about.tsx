import Constants from 'expo-constants'
import { useRouter } from 'expo-router'
import { StyleSheet, View } from 'react-native'

import { CLOUD_TRANSLATION_URL, GOOGLE_TRANSLATE_DISCLAIMER } from '@/adapters/translate/google-attribution'
import { openExternal } from '@/core/open-external'
import { CHATS_COPY } from '@/features/chats/chats-copy'
import { SETTINGS_COPY } from '@/features/settings/settings-copy'
import { useCopy, useUiLanguage } from '@/i18n/language'
import { legalUrl } from '@/i18n/legal-urls'
import { IconButton, LinkText } from '@/ui/button'
import { space } from '@/ui/look'
import { InfoButton } from '@/ui/sheet'
import { Card, Screen } from '@/ui/surface'
import { Txt } from '@/ui/text'

// Menu › About LUNKO, drawn from the design tokens like every other screen, so a theme and Daylight or Twilight
// colour it too. The attribution lines and Google's disclaimer are copied word for word from their sources, in English
// in every language. The disclaimer stays one tap away under (i), as every long text does; the rest speaks the
// person's language.
const MARKET_LINKS = [
  { text: 'Data provided by CoinGecko', url: 'https://www.coingecko.com/en/api' },
  { text: 'On-chain data provided by GeckoTerminal', url: 'https://www.geckoterminal.com' },
] as const

export function SettingsFeatureAbout() {
  const appName = Constants.expoConfig?.name ?? 'LUNKO'
  const copy = useCopy(SETTINGS_COPY)
  const page = copy.aboutPage
  const chatsCopy = useCopy(CHATS_COPY)
  const uiLanguage = useUiLanguage()
  const router = useRouter()

  return (
    <Screen
      header={
        <View style={styles.header}>
          <IconButton accessibilityLabel={chatsCopy.back} icon="caret-left" onPress={() => router.back()} />
          <Txt accessibilityRole="header" numberOfLines={2} style={styles.fill} variant="title2">
            {copy.about}
          </Txt>
        </View>
      }
    >
      <Card style={styles.card}>
        <ExternalLink text={copy.terms} url={legalUrl('terms', uiLanguage)} />
        <ExternalLink text={copy.privacyPolicy} url={legalUrl('privacy', uiLanguage)} />
      </Card>

      <Card style={styles.card}>
        <View style={styles.titleRow}>
          <Txt accessibilityRole="header" style={styles.fill} variant="title3">
            {page.translationTitle}
          </Txt>
          <InfoButton
            accessibilityLabel={page.googleNotice}
            body={GOOGLE_TRANSLATE_DISCLAIMER}
            title={page.googleNotice}
          />
        </View>
        <Txt tone="secondary" variant="subhead">
          {page.translationBody}
        </Txt>
        <ExternalLink text="Cloud Translation by Google" url={CLOUD_TRANSLATION_URL} />
      </Card>

      <Card style={styles.card}>
        <Txt accessibilityRole="header" variant="title3">
          {page.marketTitle}
        </Txt>
        <Txt tone="secondary" variant="subhead">
          {page.marketBody}
        </Txt>
        {MARKET_LINKS.map((line) => (
          <ExternalLink key={line.url} text={line.text} url={line.url} />
        ))}
      </Card>

      <Card style={styles.card}>
        <Txt accessibilityRole="header" variant="title3">
          Mia
        </Txt>
        <Txt tone="secondary" variant="subhead">
          {`${chatsCopy.botLabel}. ${chatsCopy.botServerLine}. ${page.miaBody}`}
        </Txt>
      </Card>

      <Txt align="center" tone="tertiary" variant="footnote">
        {`${appName} ${Constants.expoConfig?.version ?? ''}`.trim()}
      </Txt>
    </Screen>
  )
}

function ExternalLink({ text, url }: { text: string; url: string }) {
  return <LinkText onPress={() => void openExternal(url)}>{text}</LinkText>
}

const styles = StyleSheet.create({
  card: { gap: space[3] },
  fill: { flex: 1 },
  header: { alignItems: 'center', flexDirection: 'row', gap: space[1], marginLeft: -space[2], paddingTop: space[1] },
  titleRow: { alignItems: 'center', flexDirection: 'row', gap: space[2] },
})
