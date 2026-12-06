import Ionicons from '@expo/vector-icons/Ionicons'
import { useRouter } from 'expo-router'
import { Chip } from 'heroui-native/chip'
import { Pressable, Text, View } from 'react-native'

import { MiaAvatar } from '@/features/chats/chats-feature-mia'
import { BOT_LABEL, BOT_SERVER_LINE } from '@/features/chats/util/bot-lines'
import { ShellUiPage } from '@/features/shell/ui/shell-ui-page'

export function ChatsFeatureList() {
  const router = useRouter()

  return (
    <ShellUiPage>
      <Pressable
        accessibilityRole="button"
        className="flex-row items-center gap-3 rounded-2xl border border-neutral-200 p-4 dark:border-neutral-800"
        onPress={() => router.push('/chats/mia')}
      >
        <MiaAvatar size={48} />
        <View className="flex-1 gap-1">
          <View className="flex-row items-center gap-2">
            <Text className="text-base font-semibold text-neutral-900 dark:text-white">Mia</Text>
            <Chip color="accent" size="sm" variant="soft">
              {BOT_LABEL}
            </Chip>
          </View>
          <Text className="text-xs text-neutral-600 dark:text-neutral-400">{BOT_SERVER_LINE}</Text>
        </View>
        <Ionicons color="#9CA3AF" name="chevron-forward" size={20} />
      </Pressable>
    </ShellUiPage>
  )
}
