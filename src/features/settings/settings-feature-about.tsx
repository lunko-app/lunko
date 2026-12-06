import Constants from 'expo-constants'
import { Card } from 'heroui-native/card'
import { Linking, Pressable, Text, View } from 'react-native'

import { CLOUD_TRANSLATION_URL, GOOGLE_TRANSLATE_DISCLAIMER } from '@/adapters/translate/google-attribution'
import { MIA_SERVER_LINE } from '@/features/chats/chats-feature-mia'
import { ShellUiPage } from '@/features/shell/ui/shell-ui-page'
import packageJson from '../../../package.json'

// The attribution lines and Google's disclaimer are copied word for word from their sources.
const MARKET_LINKS = [
  { text: 'Data provided by CoinGecko', url: 'https://www.coingecko.com/en/api' },
  { text: 'On-chain data provided by GeckoTerminal', url: 'https://www.geckoterminal.com' },
] as const

export function SettingsFeatureAbout() {
  const appName = Constants.expoConfig?.name ?? 'LUNKO'

  return (
    <ShellUiPage>
      <Card className="gap-3 p-5">
        <Card.Title className="text-lg font-bold">Translation</Card.Title>
        <Text className="text-sm leading-5 text-neutral-700 dark:text-neutral-300">
          Messages in another language are translated on this phone with Google ML Kit. Google Translate powers the
          translation. The original is always one tap away.
        </Text>
        <ExternalLink text="Cloud Translation by Google" url={CLOUD_TRANSLATION_URL} />
        <View className="rounded-xl bg-neutral-100 p-3 dark:bg-neutral-900">
          <Text className="text-[11px] leading-4 text-neutral-600 dark:text-neutral-400">
            {GOOGLE_TRANSLATE_DISCLAIMER}
          </Text>
        </View>
      </Card>

      <Card className="gap-3 p-5">
        <Card.Title className="text-lg font-bold">Market data</Card.Title>
        <Text className="text-sm leading-5 text-neutral-700 dark:text-neutral-300">
          Token cards show risk signals, not a verdict.
        </Text>
        {MARKET_LINKS.map((line) => (
          <ExternalLink key={line.url} text={line.text} url={line.url} />
        ))}
      </Card>

      <Card className="gap-3 p-5">
        <Card.Title className="text-lg font-bold">Mia</Card.Title>
        <Text className="text-sm leading-5 text-neutral-700 dark:text-neutral-300">
          {MIA_SERVER_LINE}. Mia answers from a fixed script, without AI.
        </Text>
      </Card>

      <Text className="py-3 text-center text-muted">{`${appName} v${packageJson.version}`}</Text>
    </ShellUiPage>
  )
}

function ExternalLink({ text, url }: { text: string; url: string }) {
  return (
    <Pressable accessibilityRole="link" hitSlop={6} onPress={() => void Linking.openURL(url)}>
      <Text className="text-sm text-sky-700 underline dark:text-sky-300">{text}</Text>
    </Pressable>
  )
}
