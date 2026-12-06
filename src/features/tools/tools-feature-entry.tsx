import Ionicons from '@expo/vector-icons/Ionicons'
import { Link } from 'expo-router'
import { Card } from 'heroui-native/card'
import type { ComponentProps } from 'react'
import { Pressable, View } from 'react-native'

import { useTheme } from '@/features/shell/data-access/use-theme'
import { ShellUiPage } from '@/features/shell/ui/shell-ui-page'

type ToolIcon = ComponentProps<typeof Ionicons>['name']
type ToolItem = {
  description: string
  href: `/tools/${string}`
  icon: ToolIcon
  id: string
  summary: string
  title: string
}

const toolItems = [
  {
    description: 'Run the example wallet requests for signing in, signing messages, and sending transactions.',
    href: '/tools/wallet-actions',
    icon: 'wallet-outline',
    id: 'wallet-actions',
    summary: 'Wallet examples for signing in, signing messages, and sending transactions.',
    title: 'Wallet actions',
  },
  {
    description: 'Send a message through our messaging server, then sign the reply with the wallet.',
    href: '/tools/messaging',
    icon: 'chatbubbles-outline',
    id: 'messaging',
    summary: 'Messages and a wallet signature in one app.',
    title: 'Messaging',
  },
  {
    description:
      'Download Ukrainian, English and Japanese, then measure how fast 200 characters translate on the phone.',
    href: '/tools/translate',
    icon: 'language-outline',
    id: 'translate',
    summary: 'On-device translation models and speed.',
    title: 'Translation',
  },
  {
    description: 'Share a link, text or picture from Telegram, X or the gallery and see what arrives.',
    href: '/tools/share',
    icon: 'share-outline',
    id: 'share',
    summary: 'Sharing from other apps.',
    title: 'Share',
  },
  {
    description: 'Practice money on devnet: pay another LUNKO user with the amount hidden, proved on this phone.',
    href: '/tools/hidden',
    icon: 'eye-off-outline',
    id: 'hidden',
    summary: 'Hidden amounts with practice money.',
    title: 'Hidden amounts',
  },
  {
    description: 'Record a short Ukrainian voice message, recognize it on the phone and translate it.',
    href: '/tools/voice',
    icon: 'mic-outline',
    id: 'voice',
    summary: 'Voice message to translated text, on the phone.',
    title: 'Voice',
  },
] as const satisfies readonly ToolItem[]

export function ToolsFeatureEntry() {
  const { tintColor } = useTheme()

  return (
    <ShellUiPage>
      {toolItems.map((item) => (
        <Link asChild href={item.href} key={item.id}>
          <Pressable accessibilityRole="button">
            <Card className="gap-2 p-5">
              <View className="flex-row items-center gap-2">
                <Ionicons color={tintColor} name={item.icon} size={22} />
                <Card.Title className="flex-1 text-xl font-bold">{item.title}</Card.Title>
                <Ionicons color={tintColor} name="chevron-forward" size={18} />
              </View>
              <Card.Description className="leading-relaxed">{item.description}</Card.Description>
            </Card>
          </Pressable>
        </Link>
      ))}
    </ShellUiPage>
  )
}
