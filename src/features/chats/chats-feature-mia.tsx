import { useRouter } from 'expo-router'
import type { ReactNode } from 'react'
import { StyleSheet, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { MIA_INBOX } from '@/core/config'
import { useReaderLanguage } from '@/features/account/data-access/account-store'
import { CHATS_COPY } from '@/features/chats/chats-copy'
import { $cardForMia } from '@/features/chats/data-access/card-for-mia'
import { BotPill } from '@/features/chats/ui/chat-ui-bot-pill'
import { MIA_NAME } from '@/features/chats/util/display-name'
import { ChatUiConversation } from '@/features/chats/ui/chat-ui-conversation'
import { botHello } from '@/features/chats/util/bot-hello'
import { useAppCluster } from '@/features/cluster/data-access/cluster-provider'
import { useCopy } from '@/i18n/language'
import { Avatar } from '@/ui/avatar'
import { Button, IconButton } from '@/ui/button'
import { ChatBackground } from '@/ui/chat-background'
import { space, usePalette } from '@/ui/look'
import { Card } from '@/ui/surface'
import { Txt } from '@/ui/text'

// The chat with Mia, the demo contact: a scripted bot on our server. Her header says so on every
// screen of the chat: "Demo bot" and "This is a conversation with the LUNKO server" (H-03).

export function ChatsFeatureMia() {
  const copy = useCopy(CHATS_COPY)
  const { cluster } = useAppCluster()
  const readerLanguage = useReaderLanguage()
  if (!MIA_INBOX) {
    return (
      <ChatFrame>
        <Card style={styles.notice}>
          <Txt variant="bodyStrong">{copy.unavailableTitle}</Txt>
          <Txt tone="secondary" variant="body">
            {copy.unavailableBody}
          </Txt>
        </Card>
      </ChatFrame>
    )
  }
  return (
    <ChatUiConversation
      cardOutbox={$cardForMia}
      empty={(send, sending) => (
        <View style={styles.empty}>
          <Txt align="center" tone="secondary" variant="body">
            {copy.miaHint}
          </Txt>
          <Button disabled={sending} onPress={() => send(botHello(cluster.id, readerLanguage))}>
            {copy.sayHi}
          </Button>
        </View>
      )}
      fromBot
      header={(onClear) => <MiaHeader onClear={onClear} />}
      peer={MIA_INBOX}
      peerName={MIA_NAME}
    />
  )
}

function ChatFrame({ children }: { children: ReactNode }) {
  const palette = usePalette()
  const insets = useSafeAreaInsets()
  return (
    <View style={[styles.frame, { backgroundColor: palette.canvas, paddingTop: insets.top }]}>
      <ChatBackground />
      <MiaHeader />
      {children}
    </View>
  )
}

export function MiaAvatar({ size = 40 }: { size?: number }) {
  return <Avatar accent="iris" label="M" ring seed="mia" size={size} />
}

/** Mia's header: her name, the "Demo bot" tag and the server line on every screen of her chat (H-03). */
export function MiaHeader({ onClear }: { onClear?: () => void }) {
  const copy = useCopy(CHATS_COPY)
  const router = useRouter()
  return (
    <View style={styles.header}>
      <IconButton accessibilityLabel={copy.back} icon="caret-left" onPress={() => router.back()} />
      <MiaAvatar size={40} />
      <View style={styles.headerText}>
        <View style={styles.nameRow}>
          <Txt numberOfLines={1} variant="bodyStrong">
            {MIA_NAME}
          </Txt>
          <BotPill />
        </View>
        {/* The server line is a required honesty line (H-03): never cut, so two lines where a language is long. */}
        <Txt numberOfLines={2} tone="secondary" variant="footnote">
          {copy.botServerLine}
        </Txt>
      </View>
      {onClear ? <IconButton accessibilityLabel={copy.clear} icon="broom" onPress={onClear} /> : null}
    </View>
  )
}

const styles = StyleSheet.create({
  empty: { alignItems: 'center', gap: space[4], paddingHorizontal: space[6], paddingVertical: space[12] },
  frame: { flex: 1 },
  header: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: space[2],
    paddingHorizontal: space[2],
    paddingVertical: space[1],
  },
  headerText: { flex: 1, gap: 2, marginLeft: space[1] },
  nameRow: { alignItems: 'center', flexDirection: 'row', gap: space[2] },
  notice: { gap: space[2], marginHorizontal: space[3] },
})
