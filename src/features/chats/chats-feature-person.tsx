import { useStore } from '@nanostores/react'
import { useNavigation, useRouter } from 'expo-router'
import { useEffect, useState } from 'react'
import { StyleSheet, View } from 'react-native'

import { CHATS_COPY } from '@/features/chats/chats-copy'
import { MiaHeader } from '@/features/chats/chats-feature-mia'
import {
  $chatList,
  $contacts,
  blockPerson,
  confirmName,
  decideRequest,
  MIA_CHATS,
} from '@/features/chats/data-access/chat-directory'
import { ChatUiConversation } from '@/features/chats/ui/chat-ui-conversation'
import { MIA_NAME, peerView, type PeerView } from '@/features/chats/util/display-name'
import { INBOX_ID } from '@/features/chats/util/invite'
import { SAFETY_COPY } from '@/features/safety/safety-copy'
import { formatError } from '@/features/wallet/util/format-error'
import { useCopy } from '@/i18n/language'
import { Avatar, initials } from '@/ui/avatar'
import { Button, IconButton } from '@/ui/button'
import { Icon } from '@/ui/icon'
import { motion, radius, space, usePalette } from '@/ui/look'
import { Row } from '@/ui/row'
import { InfoButton, Sheet } from '@/ui/sheet'
import { Card } from '@/ui/surface'
import { Txt } from '@/ui/text'

// A chat with a person. The header shows the person's name, or the @name without one, only once
// Lunko Edge confirmed that this inbox is that @name's; until then it says the name is not
// verified. The ⋯ menu opens with the person card, where the @name is the quiet second line,
// then holds clearing the chat on this phone, a report and blocking.

export function ChatsFeaturePerson({ inboxId }: { inboxId: string }) {
  const copy = useCopy(CHATS_COPY)
  const safety = useCopy(SAFETY_COPY)
  const router = useRouter()
  const navigation = useNavigation()
  const contacts = useStore($contacts)
  const list = useStore($chatList)
  const contact = contacts[inboxId]
  const handle = contact?.handle
  const valid = INBOX_ID.test(inboxId)
  // A deleted request keeps its look while the screen closes, even when the list drops it first.
  const [deleted, setDeleted] = useState(false)
  const isRequest = deleted || (list.status === 'ready' && list.requests.some((chat) => chat.peerInboxId === inboxId))
  const view = peerView(inboxId, contact, copy.newContact, MIA_CHATS, isRequest)

  useEffect(() => {
    if (valid && !view.bot) void confirmName(inboxId)
  }, [inboxId, valid, view.bot])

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

  // Mia on another server of ours is still Mia: her chat says she is a demo bot.
  if (view.bot) {
    return (
      <ChatUiConversation
        empty={() => <PersonEmpty />}
        fromBot
        header={(onClear) => <MiaHeader onClear={onClear} />}
        peer={inboxId}
        peerName={MIA_NAME}
      />
    )
  }

  return (
    <ChatUiConversation
      empty={() => <PersonEmpty />}
      fromBot={false}
      header={(onClear) => <PersonHeader inboxId={inboxId} onClear={onClear} view={view} />}
      peer={inboxId}
      peerHandle={handle}
      peerName={view.title}
      request={
        isRequest
          ? {
              onAccept: () => decideRequest(inboxId, true),
              // The chat closes once the server took the choice; until then the request stays open. A
              // person who went back meanwhile is already elsewhere, and stays there.
              onDelete: async () => {
                await decideRequest(inboxId, false)
                setDeleted(true)
                if (navigation.isFocused()) router.back()
              },
              onReport: {
                label: safety.blockAndReport,
                onPress: () => router.push({ params: { block: '1', inbox: inboxId }, pathname: '/chats/report' }),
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

type Menu = 'closed' | 'menu' | 'block'

function PersonHeader({ inboxId, onClear, view }: { inboxId: string; onClear?: () => void; view: PeerView }) {
  const copy = useCopy(CHATS_COPY)
  const safety = useCopy(SAFETY_COPY)
  const router = useRouter()
  const palette = usePalette()
  const [menu, setMenu] = useState<Menu>('closed')
  const [blocking, setBlocking] = useState(false)
  const [blockFailed, setBlockFailed] = useState(false)
  // Sentences name the person by the @name, which no language declines; the card above pairs it
  // with their name. Unchecked, the person is "this person": an unvouched name is not repeated.
  const { checked } = view
  const name = checked ? (view.handleLine ?? view.title) : safety.thisPerson

  // One sheet at a time: the next opens once the menu has slid away.
  const after = (work: () => void) => {
    setMenu('closed')
    setTimeout(work, motion.duration.base)
  }

  const block = async () => {
    setBlocking(true)
    setBlockFailed(false)
    try {
      await blockPerson(inboxId)
      setMenu('closed')
      router.back()
    } catch (error) {
      console.warn('[chat] not blocked:', formatError(error))
      setBlockFailed(true)
    } finally {
      setBlocking(false)
    }
  }

  return (
    <View style={styles.header}>
      <IconButton accessibilityLabel={copy.back} icon="caret-left" onPress={() => router.back()} />
      <Avatar label={initials(view.avatar)} seed={view.seed} size={40} />
      <View style={styles.headerText}>
        <Txt numberOfLines={1} variant="bodyStrong">
          {view.title}
        </Txt>
        {checked ? null : (
          <View style={styles.unverified}>
            <Txt color={palette.mood.caution.text} numberOfLines={1} variant="footnote">
              {copy.nameNotChecked}
            </Txt>
            <InfoButton body={copy.nameInfo} size={16} title={copy.nameInfoTitle} />
          </View>
        )}
      </View>
      <IconButton accessibilityLabel={safety.more} icon="dots-three" onPress={() => setMenu('menu')} />
      <Sheet onClose={() => setMenu('closed')} open={menu === 'menu'}>
        {checked ? <PersonCard view={view} /> : null}
        <View>
          {onClear ? (
            <Row leading={<MenuIcon name="broom" />} onPress={() => after(onClear)} title={copy.clear} titleLines={2} />
          ) : null}
          <Row
            leading={<MenuIcon name="megaphone" />}
            onPress={() => after(() => router.push({ params: { inbox: inboxId }, pathname: '/chats/report' }))}
            title={safety.report}
            titleLines={2}
          />
          <Row
            leading={<MenuIcon danger name="eye-slash" />}
            onPress={() => after(() => setMenu('block'))}
            title={safety.blockName(name)}
            titleLines={2}
          />
        </View>
      </Sheet>
      <Sheet onClose={() => setMenu('closed')} open={menu === 'block'} title={safety.blockTitle(name)}>
        <Txt tone="secondary">{safety.blockBody}</Txt>
        {blockFailed ? (
          <Txt color={palette.mood.danger.text} variant="subhead">
            {safety.blockFailed}
          </Txt>
        ) : null}
        <Button kind="danger" loading={blocking} onPress={() => void block()}>
          {safety.block}
        </Button>
      </Sheet>
    </View>
  )
}

/** Who this is: the name, and under it the @name Edge confirmed, where it matters. */
function PersonCard({ view }: { view: PeerView }) {
  const palette = usePalette()
  return (
    <View accessibilityRole="header" accessible style={styles.card}>
      <Avatar label={initials(view.avatar)} seed={view.seed} size={56} />
      <View style={styles.cardText}>
        <Txt numberOfLines={1} variant="title3">
          {view.title}
        </Txt>
        {view.handleLine ? (
          <Txt color={palette.text3} numberOfLines={1} variant="subhead">
            {view.handleLine}
          </Txt>
        ) : null}
      </View>
    </View>
  )
}

function MenuIcon({ danger = false, name }: { danger?: boolean; name: 'broom' | 'megaphone' | 'eye-slash' }) {
  const palette = usePalette()
  return (
    <View style={[styles.menuIcon, { backgroundColor: danger ? palette.mood.danger.tint : palette.sunken }]}>
      <Icon color={danger ? palette.mood.danger.text : palette.text2} name={name} size={20} />
    </View>
  )
}

const styles = StyleSheet.create({
  card: { alignItems: 'center', flexDirection: 'row', gap: space[3], paddingBottom: space[3] },
  cardText: { flex: 1, gap: 2 },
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
  menuIcon: { alignItems: 'center', borderRadius: radius.sm, height: 40, justifyContent: 'center', width: 40 },
  notice: { gap: space[2] },
  unverified: { alignItems: 'center', flexDirection: 'row', gap: space[1] },
})
