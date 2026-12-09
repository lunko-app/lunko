import { useStore } from '@nanostores/react'
import { useRouter } from 'expo-router'
import { useEffect } from 'react'
import { StyleSheet, View } from 'react-native'

import { CHATS_COPY } from '@/features/chats/chats-copy'
import { $chatList, $contacts, confirmName, decideRequest } from '@/features/chats/data-access/chat-directory'
import { ChatUiConversation } from '@/features/chats/ui/chat-ui-conversation'
import { INBOX_ID } from '@/features/chats/util/invite'
import { useCopy } from '@/i18n/language'
import { Avatar, initials } from '@/ui/avatar'
import { IconButton } from '@/ui/button'
import { Icon } from '@/ui/icon'
import { space, usePalette } from '@/ui/look'
import { InfoButton } from '@/ui/sheet'
import { Card } from '@/ui/surface'
import { Txt } from '@/ui/text'

// A chat with a person. The header shows the @name only once Lunko Edge confirmed that this inbox
// is that name's (IDENTITY); until then it says the name is not verified.

export function ChatsFeaturePerson({ inboxId }: { inboxId: string }) {
  const copy = useCopy(CHATS_COPY)
  const router = useRouter()
  const contacts = useStore($contacts)
  const list = useStore($chatList)
  const handle = contacts[inboxId]?.handle
  const valid = INBOX_ID.test(inboxId)
  const isRequest = list.status === 'ready' && list.requests.some((chat) => chat.peerInboxId === inboxId)

  useEffect(() => {
    if (valid) void confirmName(inboxId)
  }, [inboxId, valid])

  if (!valid) {
    return (
      <View style={styles.invalid}>
        <Card style={styles.notice}>
          <Txt variant="bodyStrong">{copy.notOpened}</Txt>
          <IconButton accessibilityLabel={copy.back} icon="caret-left" onPress={() => router.back()} />
        </Card>
      </View>
    )
  }

  return (
    <ChatUiConversation
      empty={() => <PersonEmpty />}
      fromBot={false}
      header={(onClear) => <PersonHeader handle={handle} inboxId={inboxId} onClear={onClear} />}
      peer={inboxId}
      peerHandle={handle}
      peerName={handle ? `@${handle}` : copy.newContact}
      request={
        isRequest
          ? {
              onAccept: () => void decideRequest(inboxId, true),
              onDelete: () => {
                void decideRequest(inboxId, false)
                router.back()
              },
            }
          : undefined
      }
    />
  )
}

function PersonEmpty() {
  const copy = useCopy(CHATS_COPY)
  const palette = usePalette()
  return (
    <View style={styles.empty}>
      <Icon color={palette.text3} name="lock" size={20} />
      <Txt align="center" tone="tertiary" variant="footnote">
        {copy.encrypted}
      </Txt>
    </View>
  )
}

function PersonHeader({ handle, inboxId, onClear }: { handle?: string; inboxId: string; onClear?: () => void }) {
  const copy = useCopy(CHATS_COPY)
  const router = useRouter()
  const palette = usePalette()
  return (
    <View style={styles.header}>
      <IconButton accessibilityLabel={copy.back} icon="caret-left" onPress={() => router.back()} />
      <Avatar label={handle ? initials(handle) : '?'} seed={handle ?? inboxId} size={40} />
      <View style={styles.headerText}>
        <Txt numberOfLines={1} variant="bodyStrong">
          {handle ? `@${handle}` : copy.newContact}
        </Txt>
        {handle ? null : (
          <View style={styles.unverified}>
            <Txt color={palette.mood.caution.text} numberOfLines={1} variant="footnote">
              {copy.nameNotChecked}
            </Txt>
            <InfoButton body={copy.nameInfo} size={16} title={copy.nameInfoTitle} />
          </View>
        )}
      </View>
      {onClear ? <IconButton accessibilityLabel={copy.clear} icon="broom" onPress={onClear} /> : null}
    </View>
  )
}

const styles = StyleSheet.create({
  empty: { alignItems: 'center', gap: space[2], paddingHorizontal: space[8], paddingVertical: space[12] },
  header: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: space[2],
    paddingHorizontal: space[2],
    paddingVertical: space[1],
  },
  headerText: { flex: 1, gap: 2, marginLeft: space[1] },
  invalid: { flex: 1, justifyContent: 'center', padding: space[4] },
  notice: { gap: space[2] },
  unverified: { alignItems: 'center', flexDirection: 'row', gap: space[1] },
})
