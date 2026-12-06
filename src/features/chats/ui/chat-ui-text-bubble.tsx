import Ionicons from '@expo/vector-icons/Ionicons'
import { Button } from 'heroui-native/button'
import { useState } from 'react'
import { Pressable, Text, View } from 'react-native'

import type { MessagingText } from '@/adapters/messaging/xmtp'
import { TRANSLATE_WITH_GOOGLE } from '@/adapters/translate/google-attribution'
import { useTranslatedText } from '@/features/chats/data-access/use-translated-text'
import { ChatUiGoogleBadge } from '@/features/chats/ui/chat-ui-google-badge'
import { useReaderLanguage } from '@/features/account/data-access/account-store'
import { languageName } from '@/features/chats/util/reader-language'
import { ShellUiInfo } from '@/features/shell/ui/shell-ui-info'

function time(date: Date) {
  return date.toLocaleTimeString([], { hour: '2-digit', hour12: false, minute: '2-digit' })
}

export function ChatUiTextBubble({ text }: { text: MessagingText }) {
  if (text.fromMe) {
    return (
      <View className="max-w-[85%] self-end rounded-2xl rounded-br-md bg-sky-600 px-3 py-2">
        <Text className="text-base text-white">{text.text}</Text>
        <Text className="mt-1 self-end text-[11px] text-sky-100">{time(text.sentAt)}</Text>
      </View>
    )
  }
  return <IncomingBubble text={text} />
}

function IncomingBubble({ text }: { text: MessagingText }) {
  const { download, translation } = useTranslatedText(text.text, true)
  const readerLanguage = useReaderLanguage()
  const [showOriginal, setShowOriginal] = useState(false)
  const translated = translation.status === 'translated'

  return (
    <View className="max-w-[85%] gap-1 self-start rounded-2xl rounded-bl-md bg-neutral-100 px-3 py-2 dark:bg-neutral-800">
      <Text className="text-base text-neutral-900 dark:text-white">{translated ? translation.text : text.text}</Text>

      {translation.status === 'checking' || translation.status === 'translating' ? (
        <View className="flex-row items-center gap-1">
          <Ionicons color="#7C3AED" name="language-outline" size={14} />
          <Text className="text-xs text-violet-700 dark:text-violet-300">
            Translating on this phone into {languageName(readerLanguage)}…
          </Text>
        </View>
      ) : null}

      {translated ? (
        <View className="gap-1.5">
          {/* The label says the phone made the translation; one tap shows the original. */}
          <View className="flex-row flex-wrap items-center gap-1">
            <Ionicons color="#7C3AED" name="language-outline" size={14} />
            <Text className="text-xs text-violet-700 dark:text-violet-300">Translated on device ·</Text>
            <Pressable accessibilityRole="button" hitSlop={8} onPress={() => setShowOriginal((value) => !value)}>
              <Text className="text-xs font-semibold text-violet-700 underline dark:text-violet-300">
                {showOriginal ? 'Hide original' : 'Show original'}
              </Text>
            </Pressable>
          </View>
          {showOriginal ? <Text className="text-sm text-neutral-500 dark:text-neutral-400">{text.text}</Text> : null}
          <ChatUiGoogleBadge />
        </View>
      ) : null}

      {translation.status === 'needs-model' || translation.status === 'downloading' ? (
        <View className="gap-2 pt-1">
          {/* The language pair stays on the bubble; how the download works waits under (i) (B-09). */}
          <View className="flex-row items-center gap-1.5">
            <Text className="text-xs text-neutral-500 dark:text-neutral-400">
              {languageName(translation.source)} → {languageName(readerLanguage)}
            </Text>
            <ShellUiInfo
              accessibilityLabel="How translation works"
              body="Each language downloads once, up to about 60 MB. After that, translation happens on this phone, offline."
              title="Translation on this phone"
            />
          </View>
          <Button isDisabled={translation.status === 'downloading'} size="sm" variant="outline" onPress={download}>
            {translation.status === 'downloading' ? 'Downloading…' : TRANSLATE_WITH_GOOGLE}
          </Button>
        </View>
      ) : null}

      {translation.status === 'unavailable' ? (
        <Text className="text-xs text-neutral-500 dark:text-neutral-400">{translation.reason}</Text>
      ) : null}

      <Text className="self-end text-[11px] text-neutral-500 dark:text-neutral-400">{time(text.sentAt)}</Text>
    </View>
  )
}
