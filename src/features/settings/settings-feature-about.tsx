import Constants from 'expo-constants'
import { Card } from 'heroui-native/card'
import { Pressable, Text, View } from 'react-native'

import { CLOUD_TRANSLATION_URL, GOOGLE_TRANSLATE_DISCLAIMER } from '@/adapters/translate/google-attribution'
import { openExternal } from '@/core/open-external'
import { CHATS_COPY } from '@/features/chats/chats-copy'
import { SETTINGS_COPY } from '@/features/settings/settings-copy'
import { ShellUiInfo } from '@/features/shell/ui/shell-ui-info'
import { ShellUiPage } from '@/features/shell/ui/shell-ui-page'
import { useCopy, useUiLanguage } from '@/i18n/language'
import { legalUrl } from '@/i18n/legal-urls'

// The attribution lines and Google's disclaimer are copied word for word from their sources, in English in every
// language. The disclaimer stays one tap away under (i), as every long text does; the rest speaks the person's language.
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

  return (
    <ShellUiPage>
      <Card className="gap-3 p-5">
        <ExternalLink text={copy.terms} url={legalUrl('terms', uiLanguage)} />
        <ExternalLink text={copy.privacyPolicy} url={legalUrl('privacy', uiLanguage)} />
      </Card>

      <Card className="gap-3 p-5">
        <View className="flex-row items-center justify-between">
          <Card.Title className="text-lg font-bold">{page.translationTitle}</Card.Title>
          <ShellUiInfo
            accessibilityLabel={page.googleNotice}
            body={GOOGLE_TRANSLATE_DISCLAIMER}
            title={page.googleNotice}
          />
        </View>
        <Text className="text-sm leading-5 text-neutral-700 dark:text-neutral-300">{page.translationBody}</Text>
        <ExternalLink text="Cloud Translation by Google" url={CLOUD_TRANSLATION_URL} />
      </Card>

      <Card className="gap-3 p-5">
        <Card.Title className="text-lg font-bold">{page.marketTitle}</Card.Title>
        <Text className="text-sm leading-5 text-neutral-700 dark:text-neutral-300">{page.marketBody}</Text>
        {MARKET_LINKS.map((line) => (
          <ExternalLink key={line.url} text={line.text} url={line.url} />
        ))}
      </Card>

      <Card className="gap-3 p-5">
        <Card.Title className="text-lg font-bold">Mia</Card.Title>
        <Text className="text-sm leading-5 text-neutral-700 dark:text-neutral-300">
          {`${chatsCopy.botLabel}. ${chatsCopy.botServerLine}. ${page.miaBody}`}
        </Text>
      </Card>

      <Text className="py-3 text-center text-muted">{`${appName} ${Constants.expoConfig?.version ?? ''}`.trim()}</Text>
    </ShellUiPage>
  )
}

function ExternalLink({ text, url }: { text: string; url: string }) {
  return (
    <Pressable accessibilityRole="link" hitSlop={6} onPress={() => void openExternal(url)}>
      <Text className="text-sm text-sky-700 underline dark:text-sky-300">{text}</Text>
    </Pressable>
  )
}
