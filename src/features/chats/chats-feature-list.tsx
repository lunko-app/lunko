import { useRouter } from 'expo-router'
import { StyleSheet } from 'react-native'

import { CHATS_COPY } from '@/features/chats/chats-copy'
import { MiaAvatar } from '@/features/chats/chats-feature-mia'
import { BotPill } from '@/features/chats/ui/chat-ui-bot-pill'
import { useCopy } from '@/i18n/language'
import { Row } from '@/ui/row'
import { Card, Screen } from '@/ui/surface'

// Chats (P-03): one list. Today it holds the chat with Mia, the demo contact; every bot chat says
// it is a demo bot and a conversation with our server (H-03).

export function ChatsFeatureList() {
  const router = useRouter()
  const copy = useCopy(CHATS_COPY)

  return (
    <Screen title={copy.title}>
      <Card padded={false} style={styles.list}>
        <Row
          accessibilityLabel={`Mia, ${copy.botLabel}. ${copy.botServerLine}`}
          chevron
          leading={<MiaAvatar size={52} />}
          onPress={() => router.push('/chats/mia')}
          subtitle={copy.botServerLine}
          subtitleLines={2}
          title="Mia"
          titleAccessory={<BotPill />}
        />
      </Card>
    </Screen>
  )
}

const styles = StyleSheet.create({
  list: { paddingHorizontal: 16, paddingVertical: 4 },
})
