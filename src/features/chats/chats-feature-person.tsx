import { useStore } from '@nanostores/react'
import { useRouter } from 'expo-router'
import { useEffect, useState } from 'react'
import { StyleSheet, View } from 'react-native'

import { CHATS_COPY } from '@/features/chats/chats-copy'
import {
  $chatList,
  $contacts,
  blockPerson,
  confirmName,
  decideRequest,
} from '@/features/chats/data-access/chat-directory'
import { ChatUiConversation } from '@/features/chats/ui/chat-ui-conversation'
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

// A chat with a person. The header shows the @name only once Lunko Edge confirmed that this inbox
// is that name's (IDENTITY); until then it says the name is not verified. The ⋯ menu holds clearing
// the chat on this phone, a report and blocking (SOCIAL «Блок, скарга, видалення облікового запису»).

export function ChatsFeaturePerson({ inboxId }: { inboxId: string }) {
  const copy = useCopy(CHATS_COPY)
  const safety = useCopy(SAFETY_COPY)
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

function PersonHeader({ handle, inboxId, onClear }: { handle?: string; inboxId: string; onClear?: () => void }) {
  const copy = useCopy(CHATS_COPY)
  const safety = useCopy(SAFETY_COPY)
  const router = useRouter()
  const palette = usePalette()
  const [menu, setMenu] = useState<Menu>('closed')
  const [blocking, setBlocking] = useState(false)
  const [blockFailed, setBlockFailed] = useState(false)
  const name = handle ? `@${handle}` : safety.thisPerson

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
      <IconButton accessibilityLabel={safety.more} icon="dots-three" onPress={() => setMenu('menu')} />
      <Sheet onClose={() => setMenu('closed')} open={menu === 'menu'}>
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

function MenuIcon({ danger = false, name }: { danger?: boolean; name: 'broom' | 'megaphone' | 'eye-slash' }) {
  const palette = usePalette()
  return (
    <View style={[styles.menuIcon, { backgroundColor: danger ? palette.mood.danger.tint : palette.sunken }]}>
      <Icon color={danger ? palette.mood.danger.text : palette.text2} name={name} size={20} />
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
  menuIcon: { alignItems: 'center', borderRadius: radius.sm, height: 40, justifyContent: 'center', width: 40 },
  notice: { gap: space[2] },
  unverified: { alignItems: 'center', flexDirection: 'row', gap: space[1] },
})
