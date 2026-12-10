import { useStore } from '@nanostores/react'
import { type Href, useRouter } from 'expo-router'
import { useEffect, useState } from 'react'
import { Pressable, StyleSheet, View } from 'react-native'
import Animated, { FadeInDown, FadeOut, useAnimatedStyle, useSharedValue, withSpring } from 'react-native-reanimated'

import type { ChatSummary } from '@/adapters/messaging/xmtp'
import { type ChatsCopy, CHATS_COPY } from '@/features/chats/chats-copy'
import { openInviteSheet } from '@/features/chats/chats-feature-invite-sheet'
import { MiaAvatar } from '@/features/chats/chats-feature-mia'
import { $chatList, $contacts, MIA_CHATS, refreshChats } from '@/features/chats/data-access/chat-directory'
import { clipboardMayHoldLink, readClipboardText } from '@/features/chats/data-access/invite-share'
import {
  $pendingInvite,
  answerInviteQuestion,
  inviteQuestionAnswered,
} from '@/features/chats/data-access/pending-invite'
import { INVITE_COPY } from '@/features/chats/invite-copy'
import { BotPill } from '@/features/chats/ui/chat-ui-bot-pill'
import type { Contact } from '@/features/chats/util/contacts'
import { MIA_NAME, peerView } from '@/features/chats/util/display-name'
import { findInvite, invitePath, readHello } from '@/features/chats/util/invite'
import { messageLabel } from '@/features/chats/util/message-label'
import { useCopy } from '@/i18n/language'
import { Avatar, initials } from '@/ui/avatar'
import { Button, IconButton } from '@/ui/button'
import { Icon } from '@/ui/icon'
import { alpha, motion, radius, space, usePalette } from '@/ui/look'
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
  const inviteCopy = useCopy(INVITE_COPY)
  const list = useStore($chatList)
  const contacts = useStore($contacts)
  const chats = list.status === 'ready' ? list.chats : []
  const requests = list.status === 'ready' ? list.requests : []

  const fresh = list.status === 'ready' && chats.length === 0 && requests.length === 0
  // An empty list offers Invite and Scan in its own card: the header does not say them twice.
  const empty = list.status === 'ready' && chats.length === 0
  // While «Were you invited?» asks, it is the screen's one main action: the empty card waits.
  const [asking, setAsking] = useState(false)

  return (
    <Screen
      accessory={
        empty ? undefined : (
          <View style={styles.actions}>
            {/* One way to bring a friend: the sheet holds the messengers, the contacts and the QR code. */}
            <InvitePill label={inviteCopy.invite} />
            <IconButton accessibilityLabel={copy.scanQr} icon="scan" onPress={() => router.push('/chats/scan')} />
          </View>
        )
      }
      onRefresh={() => void refreshChats()}
      title={copy.title}
    >
      {fresh ? <InvitedCard onShown={setAsking} /> : null}
      <Card padded={false} style={styles.list}>
        <Row
          accessibilityLabel={`${MIA_NAME}, ${copy.botLabel}. ${copy.botServerLine}`}
          chevron
          leading={<MiaAvatar size={52} />}
          onPress={() => router.push('/chats/mia')}
          subtitle={copy.botServerLine}
          subtitleLines={2}
          title={MIA_NAME}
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

      {empty && !asking ? <PeopleEmpty /> : null}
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
  // The list shows the person's name only: the @name waits for the person card (T-216).
  const view = peerView(chat.peerInboxId, contact, copy.newContact, MIA_CHATS, request)
  const at = chat.last?.sentAt ?? chat.createdAt
  return (
    <Row
      chevron={request}
      leading={
        <View style={request ? styles.blurred : undefined}>
          <Avatar label={initials(view.avatar)} seed={view.seed} size={52} />
        </View>
      }
      onPress={onPress}
      subtitle={preview(chat, copy, request)}
      title={view.title}
      titleAccessory={view.bot ? <BotPill /> : undefined}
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
  const label = messageLabel(text, copy)
  if (label) return request ? copy.hiddenUntilAccepted : label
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
  const inviteCopy = useCopy(INVITE_COPY)
  const router = useRouter()
  const palette = usePalette()
  return (
    <Card style={styles.empty}>
      <View style={[styles.emptyIcon, { backgroundColor: palette.accentTint }]}>
        <Icon color={palette.accentText} name="user-plus" size={24} />
      </View>
      <Txt align="center" variant="title3">
        {copy.peopleEmptyTitle}
      </Txt>
      <View style={styles.emptyActions}>
        <Button icon="user-plus" onPress={openInviteSheet}>
          {inviteCopy.inviteFriend}
        </Button>
        <Button icon="scan" kind="secondary" onPress={() => router.push('/chats/scan')}>
          {copy.scanQr}
        </Button>
      </View>
    </Card>
  )
}

const AnimatedPressable = Animated.createAnimatedComponent(Pressable)

/** «Invite»: a tinted button, not a shout; the screen's one accent stays the chats themselves. */
function InvitePill({ label }: { label: string }) {
  const palette = usePalette()
  const scale = useSharedValue(1)
  const pressStyle = useAnimatedStyle(() => ({ transform: [{ scale: scale.value }] }))
  return (
    <AnimatedPressable
      accessibilityLabel={label}
      accessibilityRole="button"
      hitSlop={4}
      onPress={openInviteSheet}
      onPressIn={() => scale.set(withSpring(0.95, motion.spring.snappy))}
      onPressOut={() => scale.set(withSpring(1, motion.spring.snappy))}
      style={[
        styles.pill,
        { backgroundColor: palette.accentTint, borderColor: alpha(palette.accentFill, 0.22) },
        pressStyle,
      ]}
    >
      <Icon color={palette.accentText} name="user-plus" size={20} />
      <Txt color={palette.accentText} numberOfLines={1} variant="subhead">
        {label}
      </Txt>
    </AnimatedPressable>
  )
}

type Invited = { step: 'hidden' } | { step: 'ask' } | { step: 'missing' }

/**
 * «Were you invited?» on a fresh account (T-212). The invite page copies the link when the person
 * goes to install LUNKO; after sign-in the app offers to open it. Before the tap it only knows that
 * the clipboard may hold a link: the clipboard is read once, after «Open invitation». Asked once.
 */
function InvitedCard({ onShown }: { onShown: (shown: boolean) => void }) {
  const copy = useCopy(INVITE_COPY)
  const router = useRouter()
  const palette = usePalette()
  const pending = useStore($pendingInvite)
  const [state, setState] = useState<Invited>({ step: 'hidden' })
  const [reading, setReading] = useState(false)
  const shown = state.step !== 'hidden' && !pending

  useEffect(() => {
    onShown(shown)
  }, [onShown, shown])
  useEffect(() => () => onShown(false), [onShown])

  useEffect(() => {
    let cancelled = false
    void (async () => {
      if (await inviteQuestionAnswered()) return
      if (!(await clipboardMayHoldLink())) return
      if (!cancelled) setState({ step: 'ask' })
    })()
    return () => {
      cancelled = true
    }
  }, [])

  if (!shown) return null

  function close() {
    answerInviteQuestion()
    setState({ step: 'hidden' })
  }

  async function open() {
    setReading(true)
    const invite = findInvite((await readClipboardText()) ?? '')
    setReading(false)
    if (!invite) return setState({ step: 'missing' })
    answerInviteQuestion()
    setState({ step: 'hidden' })
    router.push(invitePath(invite) as Href)
  }

  const missing = state.step === 'missing'
  return (
    <Animated.View
      entering={FadeInDown.duration(motion.duration.slow)}
      exiting={FadeOut.duration(motion.duration.fast)}
    >
      <Card level={3} style={styles.invited}>
        <View style={styles.invitedHead}>
          <View style={[styles.emptyIcon, { backgroundColor: missing ? palette.sunken : palette.accentTint }]}>
            <Icon color={missing ? palette.text2 : palette.accentText} name="envelope-open" size={24} />
          </View>
          <View style={styles.invitedText}>
            <Txt variant="title3">{missing ? copy.missingTitle : copy.invitedTitle}</Txt>
            {missing ? (
              <Txt tone="secondary" variant="subhead">
                {copy.missingBody}
              </Txt>
            ) : null}
          </View>
        </View>
        {missing ? (
          <Button kind="secondary" onPress={close}>
            {copy.gotIt}
          </Button>
        ) : (
          <View style={styles.invitedActions}>
            <Button icon="chats-circle" loading={reading} onPress={() => void open()}>
              {copy.invitedOpen}
            </Button>
            <Button kind="ghost" onPress={close}>
              {copy.notNow}
            </Button>
          </View>
        )}
      </Card>
    </Animated.View>
  )
}

const styles = StyleSheet.create({
  actions: { flexDirection: 'row', gap: space[1] },
  blurred: { opacity: 0.45 },
  empty: { alignItems: 'center', gap: space[3], paddingVertical: space[6] },
  emptyActions: { alignSelf: 'stretch', gap: space[2] },
  emptyIcon: { alignItems: 'center', borderRadius: 24, height: 48, justifyContent: 'center', width: 48 },
  invited: { gap: space[4] },
  invitedActions: { gap: space[1] },
  invitedHead: { alignItems: 'flex-start', flexDirection: 'row', gap: space[3] },
  invitedText: { flex: 1, gap: 2 },
  pill: {
    alignItems: 'center',
    borderRadius: radius.pill,
    borderWidth: 1,
    flexDirection: 'row',
    gap: space[2],
    height: 40,
    paddingLeft: space[3],
    paddingRight: space[4],
  },
  list: { paddingHorizontal: 16, paddingVertical: 4 },
  notice: { gap: space[2] },
})
