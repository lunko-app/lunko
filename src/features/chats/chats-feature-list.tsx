import { useStore } from '@nanostores/react'
import { type Href, useRouter } from 'expo-router'
import { useEffect, useState } from 'react'
import { Pressable, StyleSheet, View } from 'react-native'
import Animated, { FadeInDown, FadeOut, useAnimatedStyle, useSharedValue, withSpring } from 'react-native-reanimated'

import type { ChatSummary } from '@/adapters/messaging/xmtp'
import { AccountUiRevokedHere } from '@/features/account/ui/account-ui-revoked-here'
import { type ChatsCopy, CHATS_COPY } from '@/features/chats/chats-copy'
import { openInviteSheet } from '@/features/chats/chats-feature-invite-sheet'
import { MiaAvatar } from '@/features/chats/chats-feature-mia'
import { $chatList, $contacts, MIA_CHATS, refreshChats } from '@/features/chats/data-access/chat-directory'
import { readClearedUntil } from '@/features/chats/data-access/cleared-chats'
import { clipboardMayHoldLink, readClipboardText } from '@/features/chats/data-access/invite-share'
import {
  $pendingInvite,
  answerInviteQuestion,
  inviteQuestionAnswered,
} from '@/features/chats/data-access/pending-invite'
import { FIND_COPY } from '@/features/chats/find-copy'
import { INVITE_COPY } from '@/features/chats/invite-copy'
import { BotPill } from '@/features/chats/ui/chat-ui-bot-pill'
import type { Contact } from '@/features/chats/util/contacts'
import { MIA_NAME, peerView } from '@/features/chats/util/display-name'
import { findInvite, invitePath, isFoundHello, readHello } from '@/features/chats/util/invite'
import { messageLabel } from '@/features/chats/util/message-label'
import {
  dismissMakeLunkoYours,
  hideScreenBlock,
  moveScreenBlock,
  setChatDeckView,
  useChatDeckView,
  useRearrangeMode,
  useResolvedBar,
  useScreenBlocks,
  useShowMakeLunkoYours,
} from '@/features/my-lunko/data-access/layout-store'
import { MY_LUNKO_COPY } from '@/features/my-lunko/my-lunko-copy'
import { blockTitleFor, RearrangeBlockFrame, RearrangeTopBar } from '@/features/my-lunko/ui/rearrange-chrome'
import {
  canHideScreenBlock,
  chatFilterIds,
  type ChatDeckView,
  type ChatsBlockId,
  communityInBuild,
  isCommunityChatView,
} from '@/features/my-lunko/util/layout'
import { useSavedVault } from '@/features/saved/data-access/saved-store'
import { SAVED_COPY } from '@/features/saved/saved-copy'
import { SavedWorkspace } from '@/features/saved/ui/saved-workspace'
import {
  type CommunitySpaceItem,
  getSpaceEntries,
  refreshSpaces,
  useCommunitySpaces,
} from '@/features/spaces/data-access/spaces-directory'
import { SPACES_COPY, type SpacesCopy } from '@/features/spaces/spaces-copy'
import { SamplePill, SeekerPill, SpaceStatusPill } from '@/features/spaces/ui/space-pills'
import { formatPaidConfigHumanAmount } from '@/features/spaces/util/channel-pay'
import { formatTokenAmount } from '@/features/pay/pay-copy'
import { useCopy, useUiLanguage } from '@/i18n/language'
import { Avatar, initials } from '@/ui/avatar'
import { Button, IconButton } from '@/ui/button'
import { ChipRow } from '@/ui/controls'
import { Icon, type IconName } from '@/ui/icon'
import { alpha, motion, radius, space, usePalette } from '@/ui/look'
import { Row } from '@/ui/row'
import { Card, Screen, SectionTitle } from '@/ui/surface'
import { HeaderMenuButton } from '@/ui/tab-bar'
import { Txt } from '@/ui/text'

// Chats: one list. Mia, the demo contact, first: every bot chat says it is a demo bot and a
// conversation with our server. Then the people, newest first, and the requests from people the
// person does not know yet. A name shows only once Lunko Edge confirmed it for that chat. Spaces,
// channels, rooms and the Moments strip are the community preview and appear only in a build with it.

export function ChatsFeatureList() {
  const router = useRouter()
  const copy = useCopy(CHATS_COPY)
  const inviteCopy = useCopy(INVITE_COPY)
  const findCopy = useCopy(FIND_COPY)
  const myCopy = useCopy(MY_LUNKO_COPY)
  const savedCopy = useCopy(SAVED_COPY)
  const spacesCopy = useCopy(SPACES_COPY)
  const lang = useUiLanguage()
  const palette = usePalette()
  const resolvedBar = useResolvedBar()
  const rearrangeMode = useRearrangeMode()
  const screenBlocks = useScreenBlocks()
  // Spaces, channels, rooms and Moments are the community preview: a build without it offers no way in.
  const community = communityInBuild()
  const savedDeckView = useChatDeckView()
  const deckView: ChatDeckView = community || !isCommunityChatView(savedDeckView) ? savedDeckView : 'all'
  const showMakeYours = useShowMakeLunkoYours()
  const savedVault = useSavedVault()
  const list = useStore($chatList)
  const contacts = useStore($contacts)
  const allSpaces = useCommunitySpaces()
  const chats = list.status === 'ready' ? list.chats : []
  const requests = list.status === 'ready' ? list.requests : []

  useEffect(() => {
    if (community) void refreshSpaces(true)
  }, [community])

  // Each chat's "cleared up to" mark is read while the list is on screen, so a chat opens without
  // waiting for the secure store.
  useEffect(() => {
    if (list.status !== 'ready') return
    for (const chat of [...list.chats, ...list.requests]) {
      void readClearedUntil(chat.peerInboxId).catch(() => undefined)
    }
  }, [list])

  const fresh = list.status === 'ready' && chats.length === 0 && requests.length === 0
  // An empty list offers Invite and Scan in its own card: the header does not say them twice.
  const empty = list.status === 'ready' && chats.length === 0
  // While «Were you invited?» asks, it is the screen's one main action: the empty card waits.
  const [asking, setAsking] = useState(false)
  const showHeaderMenu = resolvedBar.menuInHeader && (resolvedBar.barHidden || resolvedBar.placement !== 'top')

  const visibleSpaces = !community
    ? []
    : deckView === 'all'
      ? allSpaces.filter(
          (item) =>
            (item.kind !== 'channel' || resolvedBar.defaultSections.has('channels')) &&
            (item.kind !== 'room' || resolvedBar.defaultSections.has('rooms')),
        )
      : deckView === 'groups'
        ? allSpaces.filter((item) => item.kind === 'group')
        : deckView === 'channels'
          ? allSpaces.filter((item) => item.kind === 'channel')
          : deckView === 'rooms'
            ? allSpaces.filter((item) => item.kind === 'room')
            : []

  const chipItems: { id: ChatDeckView; label: string; icon?: IconName }[] = [
    ...chatFilterIds()
      .filter(
        (id) =>
          (id !== 'channels' || resolvedBar.defaultSections.has('channels')) &&
          (id !== 'rooms' || resolvedBar.defaultSections.has('rooms')),
      )
      .map((id) => ({ id, label: myCopy.filters[id] })),
    ...(resolvedBar.defaultSections.has('saved')
      ? [{ icon: 'bookmark-simple' as const, id: 'saved' as const, label: myCopy.sections.saved.title }]
      : []),
    ...(community && resolvedBar.defaultSections.has('moments')
      ? [{ icon: 'sparkle' as const, id: 'moments' as const, label: myCopy.sections.moments.title }]
      : []),
  ]

  const showingPersonal = deckView === 'all' || deckView === 'personal'
  const showingSpaceFilter = deckView === 'groups' || deckView === 'channels' || deckView === 'rooms'

  const confirmedMomentContacts = chats
    .map((chat) => contacts[chat.peerInboxId])
    .filter((c): c is Contact & { handle: string } => Boolean(c?.handle))
    .slice(0, 6)

  function isTopBlockVisible(blockId: ChatsBlockId): boolean {
    if (screenBlocks.chatsHidden.includes(blockId)) return false
    if (blockId === 'moments') {
      return community && resolvedBar.defaultSections.has('moments') && (showingPersonal || rearrangeMode)
    }
    if (blockId === 'filters') {
      return !resolvedBar.filtersInSideRail && (chipItems.length > 1 || rearrangeMode)
    }
    return resolvedBar.defaultSections.has('saved') && (deckView === 'all' || rearrangeMode)
  }

  const visibleTopBlocks = screenBlocks.chatsOrder.filter(isTopBlockVisible)

  function renderTopBlockContent(blockId: ChatsBlockId) {
    if (blockId === 'moments') {
      return (
        <MomentsStrip
          contacts={confirmedMomentContacts}
          onOpenMoments={() => setChatDeckView('moments')}
          youLabel={myCopy.rearrange.momentsYou}
        />
      )
    }
    if (blockId === 'filters') {
      return <ChipRow items={chipItems} onSelect={setChatDeckView} selected={deckView} />
    }
    return (
      <Card padded={false} style={styles.list}>
        <Row
          accessibilityLabel={`${savedCopy.title}. ${savedVault.items.length > 0 ? savedCopy.pinnedCount(savedVault.items.length) : savedCopy.pinnedSubtitle}`}
          chevron
          leading={
            <View style={[styles.spaceLeading, { backgroundColor: palette.accentTint }]}>
              <Icon color={palette.accentText} filled name="bookmark-simple" size={24} />
            </View>
          }
          messagePreview
          onPress={() => router.push('/chats/saved')}
          subtitle={
            savedVault.items.length > 0 ? savedCopy.pinnedCount(savedVault.items.length) : savedCopy.pinnedSubtitle
          }
          subtitleLines={0}
          title={savedCopy.title}
        />
      </Card>
    )
  }

  return (
    <Screen
      accessory={
        rearrangeMode ? undefined : (
          <View style={styles.actions}>
            {!empty ? <InvitePill label={inviteCopy.invite} /> : null}
            {/* A chat by exact @name: the pencil every messenger uses for a new chat. */}
            <IconButton
              accessibilityLabel={findCopy.newChat}
              icon="pencil-simple"
              onPress={() => router.push('/chats/new')}
            />
            {community ? (
              <IconButton
                accessibilityLabel={spacesCopy.list.newSpace}
                icon="users-three"
                onPress={() => router.push('/chats/new-space')}
              />
            ) : null}
            {!empty ? (
              <IconButton accessibilityLabel={copy.scanQr} icon="scan" onPress={() => router.push('/chats/scan')} />
            ) : null}
            {showHeaderMenu ? <HeaderMenuButton /> : null}
          </View>
        )
      }
      header={rearrangeMode ? <RearrangeTopBar /> : undefined}
      onRefresh={
        rearrangeMode
          ? undefined
          : () => {
              void refreshChats()
              if (community) void refreshSpaces()
            }
      }
      title={rearrangeMode ? undefined : copy.title}
    >
      {rearrangeMode ? null : <AccountUiRevokedHere />}
      {visibleTopBlocks.map((blockId, index) => {
        const content = renderTopBlockContent(blockId)
        if (!rearrangeMode) return <View key={blockId}>{content}</View>
        return (
          <RearrangeBlockFrame
            canHide={canHideScreenBlock('chats', blockId)}
            canMoveDown={index < visibleTopBlocks.length - 1}
            canMoveUp={index > 0}
            key={blockId}
            label={blockTitleFor('chats', blockId, { myCopy })}
            onHide={() => hideScreenBlock('chats', blockId)}
            onMoveDown={() => moveScreenBlock('chats', blockId, 1)}
            onMoveUp={() => moveScreenBlock('chats', blockId, -1)}
          >
            {content}
          </RearrangeBlockFrame>
        )
      })}

      {!rearrangeMode && showMakeYours && showingPersonal ? <MakeLunkoYoursCard /> : null}
      {!rearrangeMode && fresh && showingPersonal ? <InvitedCard onShown={setAsking} /> : null}

      <View pointerEvents={rearrangeMode ? 'none' : 'auto'} style={rearrangeMode ? styles.stillList : styles.listWrap}>
        {showingPersonal ? (
          <>
            <Card padded={false} style={styles.list}>
              {deckView === 'all' && community
                ? visibleSpaces.map((spaceItem) => (
                    <SpaceRow
                      copy={spacesCopy}
                      item={spaceItem}
                      key={spaceItem.conversationId}
                      lang={lang}
                      onPress={() =>
                        router.push({
                          params: { id: spaceItem.conversationId },
                          pathname: '/chats/space',
                        })
                      }
                    />
                  ))
                : null}
              {deckView === 'all' ? (
                <Row
                  accessibilityLabel={`${MIA_NAME}, ${copy.botLabel}. ${copy.botServerLine}`}
                  chevron
                  leading={<MiaAvatar size={52} />}
                  messagePreview
                  onPress={() => router.push('/chats/mia')}
                  subtitle={copy.botServerLine}
                  subtitleLines={2}
                  title={MIA_NAME}
                  titleAccessory={<BotPill />}
                />
              ) : null}
              {chats.map((chat) => (
                <PersonRow
                  chat={chat}
                  contact={contacts[chat.peerInboxId]}
                  key={chat.peerInboxId}
                  onPress={() => router.push({ params: { inbox: chat.peerInboxId }, pathname: '/chats/person' })}
                />
              ))}
            </Card>

            {empty && !asking && !rearrangeMode ? <PeopleEmpty /> : null}
          </>
        ) : showingSpaceFilter && community ? (
          visibleSpaces.length > 0 ? (
            <>
              <Card padded={false} style={styles.list}>
                {visibleSpaces.map((spaceItem) => (
                  <SpaceRow
                    copy={spacesCopy}
                    item={spaceItem}
                    key={spaceItem.conversationId}
                    lang={lang}
                    onPress={() =>
                      router.push({
                        params: { id: spaceItem.conversationId },
                        pathname: '/chats/space',
                      })
                    }
                  />
                ))}
              </Card>
              <Button icon="plus" kind="secondary" onPress={() => router.push('/chats/new-space')}>
                {spacesCopy.list.newSpace}
              </Button>
            </>
          ) : (
            <DeckSectionEmpty view={deckView} />
          )
        ) : deckView === 'saved' ? (
          <SavedWorkspace />
        ) : (
          <DeckSectionEmpty view={deckView} />
        )}
      </View>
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

      {requests.length > 0 && showingPersonal ? (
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

function SpaceRow({
  copy,
  item,
  lang,
  onPress,
}: {
  copy: SpacesCopy
  item: CommunitySpaceItem
  lang: Parameters<typeof formatTokenAmount>[1]
  onPress: () => void
}) {
  const palette = usePalette()
  const icon: IconName = item.kind === 'room' ? 'microphone' : item.kind === 'channel' ? 'megaphone' : 'users-three'

  const isSeeker = item.metadata.access === 'seeker_sgt' || item.metadata.access === 'seeker_sgt_or_skr'
  const paidInfo = item.metadata.paid ? formatPaidConfigHumanAmount(item.metadata.paid) : null

  // Counts show only when known; a sample's counts are made up, and its row says so.
  const knownCount = item.liveListenerCount ?? item.memberCount
  const badge =
    item.kind === 'room' ? (
      knownCount !== undefined ? (
        <SpaceStatusPill icon="microphone" label={String(knownCount)} tone="accent" />
      ) : undefined
    ) : paidInfo ? (
      <SpaceStatusPill icon="lock" label={`${formatTokenAmount(paidInfo.amount, lang)} ${paidInfo.code}`} />
    ) : isSeeker ? (
      <SeekerPill label={copy.list.seekerBadge} />
    ) : undefined

  const entries = getSpaceEntries(item.conversationId)
  const newest = entries[entries.length - 1]
  const speaker = item.activeSpeakerName ?? item.creatorDisplayName
  const subtitle =
    item.kind === 'room'
      ? speaker
        ? copy.list.voiceRoomLine(speaker)
        : copy.kinds.closedRoom
      : newest
        ? item.kind === 'group'
          ? `${newest.authorName}: ${newest.text}`
          : newest.text
        : (item.metadata.description ?? copy.list.encryptedShort)

  return (
    <Row
      leading={
        <View style={[styles.spaceLeading, { backgroundColor: palette.accentTint }]}>
          <Icon color={palette.accentText} name={icon} size={24} />
        </View>
      }
      messagePreview
      onPress={onPress}
      subtitle={subtitle}
      subtitleLines={1}
      title={item.metadata.title}
      titleAccessory={
        item.isSample ? (
          <View style={styles.spaceBadges}>
            <SamplePill />
            {badge}
          </View>
        ) : (
          badge
        )
      }
      titleLines={2}
      trailing={
        <Txt color={palette.text3} tabular variant="footnote">
          {when(new Date(item.updatedAtMs))}
        </Txt>
      }
    />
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
  // The list shows the person's name only: the @name waits for the person card.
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
      messagePreview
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
  if (chat.last?.unsupported) return copy.unsupportedMessage
  const text = chat.last?.text
  if (!text) return ''
  if (readHello(text)) return isFoundHello(text) ? '' : copy.viaInvite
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

function DeckSectionEmpty({ view }: { view: Exclude<ChatDeckView, 'all' | 'personal'> }) {
  const myCopy = useCopy(MY_LUNKO_COPY)
  const chatsCopy = useCopy(CHATS_COPY)
  const palette = usePalette()

  const icon: IconName =
    view === 'groups'
      ? 'users-three'
      : view === 'channels'
        ? 'megaphone'
        : view === 'rooms'
          ? 'microphone'
          : view === 'saved'
            ? 'bookmark-simple'
            : 'sparkle'

  const title = view === 'groups' ? myCopy.filters.groups : myCopy.sections[view].emptyTitle
  const body = view === 'groups' ? chatsCopy.peopleEmptyTitle : myCopy.sections[view].emptyBody

  return (
    <Card style={styles.empty}>
      <View style={[styles.emptyIcon, { backgroundColor: palette.accentTint }]}>
        <Icon color={palette.accentText} name={icon} size={24} />
      </View>
      <Txt align="center" variant="title3">
        {title}
      </Txt>
      <Txt align="center" tone="secondary" variant="subhead">
        {body}
      </Txt>
      <Button kind="secondary" onPress={() => setChatDeckView('all')} size="small">
        {myCopy.filters.all}
      </Button>
    </Card>
  )
}

function MakeLunkoYoursCard() {
  const myCopy = useCopy(MY_LUNKO_COPY)
  const router = useRouter()
  const palette = usePalette()

  return (
    <Card level={3} style={styles.invited}>
      <View style={styles.invitedHead}>
        <View style={[styles.emptyIcon, { backgroundColor: palette.accentTint }]}>
          <Icon color={palette.accentText} name="palette" size={24} />
        </View>
        <View style={styles.invitedText}>
          <Txt variant="title3">{myCopy.makeYours.title}</Txt>
          <Txt tone="secondary" variant="subhead">
            {myCopy.makeYours.body}
          </Txt>
        </View>
      </View>
      <View style={styles.invitedActions}>
        <Button
          icon="palette"
          onPress={() => {
            dismissMakeLunkoYours()
            router.push('/settings/my-lunko')
          }}
        >
          {myCopy.makeYours.open}
        </Button>
        <Button kind="ghost" onPress={dismissMakeLunkoYours}>
          {myCopy.makeYours.dismiss}
        </Button>
      </View>
    </Card>
  )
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
 * «Were you invited?» on a fresh account. The invite page copies the link when the person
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

function MomentsStrip({
  contacts,
  onOpenMoments,
  youLabel,
}: {
  contacts: readonly (Contact & { handle: string })[]
  onOpenMoments: () => void
  youLabel: string
}) {
  const palette = usePalette()
  return (
    <View style={styles.momentsStrip}>
      <Pressable
        accessibilityLabel={youLabel}
        accessibilityRole="button"
        onPress={onOpenMoments}
        style={styles.momentTile}
      >
        <View style={[styles.momentRing, { borderColor: palette.accent }]}>
          <View style={[styles.momentAvatar, { backgroundColor: palette.accentTint }]}>
            <Icon color={palette.accentText} name="sparkle" size={20} />
          </View>
          <View style={[styles.momentPlus, { backgroundColor: palette.accent, borderColor: palette.canvas }]}>
            <Icon color={palette.onAccent} name="plus" size={11} />
          </View>
        </View>
        <Txt numberOfLines={1} tone="secondary" variant="caption" weight={600}>
          {youLabel}
        </Txt>
      </Pressable>
      {contacts.map((contact) => {
        const display = contact.name?.trim() || `@${contact.handle}`
        return (
          <Pressable
            accessibilityLabel={display}
            accessibilityRole="button"
            key={contact.inboxId}
            onPress={onOpenMoments}
            style={styles.momentTile}
          >
            <View style={[styles.momentRing, { borderColor: palette.borderStrong }]}>
              <Avatar label={initials(display)} seed={contact.inboxId} size={44} />
            </View>
            <Txt numberOfLines={1} tone="secondary" variant="caption">
              {display}
            </Txt>
          </Pressable>
        )
      })}
    </View>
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
  listWrap: { gap: space[4] },
  momentAvatar: {
    alignItems: 'center',
    borderRadius: 22,
    height: 44,
    justifyContent: 'center',
    width: 44,
  },
  momentPlus: {
    alignItems: 'center',
    borderRadius: 10,
    borderWidth: 2,
    bottom: -2,
    height: 20,
    justifyContent: 'center',
    position: 'absolute',
    right: -2,
    width: 20,
  },
  momentRing: {
    alignItems: 'center',
    borderRadius: 27,
    borderWidth: 2,
    height: 54,
    justifyContent: 'center',
    width: 54,
  },
  momentsStrip: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: space[3],
    paddingVertical: space[1],
  },
  momentTile: {
    alignItems: 'center',
    gap: 4,
    width: 62,
  },
  notice: { gap: space[2] },
  spaceBadges: { alignItems: 'center', flexDirection: 'row', flexWrap: 'wrap', gap: 4 },
  spaceLeading: {
    alignItems: 'center',
    borderRadius: 16,
    height: 52,
    justifyContent: 'center',
    width: 52,
  },
  stillList: {
    gap: space[4],
    opacity: 0.45,
  },
})
