import { useStore } from '@nanostores/react'
import { useRouter } from 'expo-router'
import { StyleSheet, View } from 'react-native'

import type { ChatSummary } from '@/adapters/messaging/xmtp'
import { type ChatsCopy, CHATS_COPY } from '@/features/chats/chats-copy'
import { MiaAvatar } from '@/features/chats/chats-feature-mia'
import { $chatList, $contacts, refreshChats } from '@/features/chats/data-access/chat-directory'
import { BotPill } from '@/features/chats/ui/chat-ui-bot-pill'
import { parseChatLink } from '@/features/chats/util/chat-links'
import type { Contact } from '@/features/chats/util/contacts'
import { readHello } from '@/features/chats/util/invite'
import { useCopy } from '@/i18n/language'
import { Avatar, initials } from '@/ui/avatar'
import { Button, IconButton } from '@/ui/button'
import { Icon } from '@/ui/icon'
import { space, usePalette } from '@/ui/look'
import { Row } from '@/ui/row'
import { Card, Screen, SectionTitle } from '@/ui/surface'
import { Txt } from '@/ui/text'

// Chats (P-03): one list. Mia, the demo contact, first: every bot chat says it is a demo bot and a
// conversation with our server (H-03). Then the people, newest first, and the requests from people
// the person does not know yet (SOCIAL «Запити на листування»). A name shows only once Lunko Edge
// confirmed it for that chat.

export function ChatsFeatureList() {
  const router = useRouter()
  const copy = useCopy(CHATS_COPY)
  const list = useStore($chatList)
  const contacts = useStore($contacts)
  const chats = list.status === 'ready' ? list.chats : []
  const requests = list.status === 'ready' ? list.requests : []

  return (
    <Screen
      accessory={
        <View style={styles.actions}>
          <IconButton accessibilityLabel={copy.myQr} icon="qr-code" onPress={() => router.push('/chats/qr')} />
          <IconButton accessibilityLabel={copy.scanQr} icon="scan" onPress={() => router.push('/chats/scan')} />
        </View>
      }
      onRefresh={() => void refreshChats()}
      title={copy.title}
    >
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
        {chats.map((chat) => (
          <PersonRow
            chat={chat}
            contact={contacts[chat.peerInboxId]}
            key={chat.peerInboxId}
            onPress={() => router.push({ params: { inbox: chat.peerInboxId }, pathname: '/chats/person' })}
          />
        ))}
      </Card>

      {list.status === 'ready' && chats.length === 0 ? <PeopleEmpty /> : null}
      {list.status === 'failed' ? (
        <Card style={styles.notice}>
          <Txt variant="bodyStrong">{copy.listFailed}</Txt>
          <Txt tone="secondary" variant="body">
            {copy.checkConnection}
          </Txt>
          <Button icon="arrow-clockwise" kind="secondary" onPress={() => void refreshChats()} size="small">
            {copy.tryAgain}
          </Button>
        </Card>
      ) : null}

      {requests.length > 0 ? (
        <>
          <SectionTitle>{`${copy.requests} · ${requests.length}`}</SectionTitle>
          <Card padded={false} style={styles.list}>
            {requests.map((chat) => (
              <PersonRow
                chat={chat}
                contact={contacts[chat.peerInboxId]}
                key={chat.peerInboxId}
                onPress={() => router.push({ params: { inbox: chat.peerInboxId }, pathname: '/chats/person' })}
                request
              />
            ))}
          </Card>
        </>
      ) : null}
    </Screen>
  )
}

function PersonRow({
  chat,
  contact,
  onPress,
  request = false,
}: {
  chat: ChatSummary
  contact?: Contact
  onPress: () => void
  request?: boolean
}) {
  const copy = useCopy(CHATS_COPY)
  const palette = usePalette()
  const handle = contact?.handle
  const title = handle ? `@${handle}` : copy.newContact
  const at = chat.last?.sentAt ?? chat.createdAt
  return (
    <Row
      chevron={request}
      leading={
        <View style={request ? styles.blurred : undefined}>
          <Avatar label={handle ? initials(handle) : '?'} seed={handle ?? chat.peerInboxId} size={52} />
        </View>
      }
      onPress={onPress}
      subtitle={preview(chat, copy, request)}
      title={title}
      trailing={
        <Txt color={palette.text3} tabular variant="footnote">
          {when(at)}
        </Txt>
      }
    />
  )
}

/** The newest message in one line, without the link a card or a payment carries. */
function preview(chat: ChatSummary, copy: ChatsCopy, request: boolean): string {
  const text = chat.last?.text
  if (!text) return ''
  if (readHello(text)) return copy.viaInvite
  const link = parseChatLink(text)
  if (link?.kind === 'asset') return request ? copy.hiddenUntilAccepted : copy.previewCard
  if (link?.kind === 'verified-request' || link?.kind === 'request') {
    return request ? copy.hiddenUntilAccepted : copy.previewRequest
  }
  if (link?.kind === 'paid') return request ? copy.hiddenUntilAccepted : copy.previewReceipt
  if (link?.kind === 'wallet-ask') return request ? copy.hiddenUntilAccepted : copy.previewWalletAsk
  if (link?.kind === 'wallet') return request ? copy.hiddenUntilAccepted : copy.previewWallet
  if (request && /lunko:\/\/|https?:\/\//i.test(text)) return copy.hiddenUntilAccepted
  return text.replace(/\s+/g, ' ')
}

/** "14:05" today, "08.12" earlier. */
function when(date: Date): string {
  const now = new Date()
  const two = (value: number) => String(value).padStart(2, '0')
  return date.toDateString() === now.toDateString()
    ? `${two(date.getHours())}:${two(date.getMinutes())}`
    : `${two(date.getDate())}.${two(date.getMonth() + 1)}`
}

function PeopleEmpty() {
  const copy = useCopy(CHATS_COPY)
  const router = useRouter()
  const palette = usePalette()
  return (
    <Card style={styles.empty}>
      <View style={[styles.emptyIcon, { backgroundColor: palette.accentTint }]}>
        <Icon color={palette.accentText} name="qr-code" size={24} />
      </View>
      <Txt align="center" variant="title3">
        {copy.peopleEmptyTitle}
      </Txt>
      <Txt align="center" tone="secondary" variant="body">
        {copy.peopleEmptyBody}
      </Txt>
      <View style={styles.emptyActions}>
        <Button icon="qr-code" onPress={() => router.push('/chats/qr')}>
          {copy.myQr}
        </Button>
        <Button icon="scan" kind="secondary" onPress={() => router.push('/chats/scan')}>
          {copy.scanQr}
        </Button>
      </View>
    </Card>
  )
}

const styles = StyleSheet.create({
  actions: { flexDirection: 'row', gap: space[1] },
  blurred: { opacity: 0.45 },
  empty: { alignItems: 'center', gap: space[3], paddingVertical: space[6] },
  emptyActions: { alignSelf: 'stretch', gap: space[2] },
  emptyIcon: { alignItems: 'center', borderRadius: 24, height: 48, justifyContent: 'center', width: 48 },
  list: { paddingHorizontal: 16, paddingVertical: 4 },
  notice: { gap: space[2] },
})
