import { useRouter } from 'expo-router'
import { useEffect, useState } from 'react'
import { StyleSheet, View } from 'react-native'
import Animated, { FadeInDown } from 'react-native-reanimated'

import { $account } from '@/features/account/data-access/account-store'
import { CHATS_COPY } from '@/features/chats/chats-copy'
import { confirmName, refreshChats, wasScanned } from '@/features/chats/data-access/chat-directory'
import { forgetPendingInvite } from '@/features/chats/data-access/pending-invite'
import { INVITE_COPY } from '@/features/chats/invite-copy'
import { claimState } from '@/features/chats/util/contacts'
import { selfView } from '@/features/chats/util/display-name'
import { helloLink, type Invite } from '@/features/chats/util/invite'
import { leaveToChats } from '@/features/chats/util/leave'
import { openSharedMessaging } from '@/features/messaging/data-access/shared-messaging'
import { formatError } from '@/features/wallet/util/format-error'
import { useCopy } from '@/i18n/language'
import { Avatar, initials } from '@/ui/avatar'
import { Button, IconButton } from '@/ui/button'
import { Icon } from '@/ui/icon'
import { motion, radius, space, usePalette } from '@/ui/look'
import { InfoButton } from '@/ui/sheet'
import { Card, Screen } from '@/ui/surface'
import { Txt } from '@/ui/text'

// An invite from a QR code or a link (SOCIAL «QR при зустрічі»): the phone asks Lunko Edge whether
// the inbox is the claimed @name's, says hello with its own @name and the invite's code, and opens
// the chat. An invite whose name Edge refuses opens nothing. A link from another app asks first:
// whoever spreads links would otherwise collect the @names of everyone who opens one. A scan with
// LUNKO's own camera is the person's intent and needs no question.

type Step = 'checking' | 'ask' | 'opening' | 'own' | 'refused' | 'failed' | 'invalid'

/** Says hello with my @name when the chat is new, then opens it. */
async function openChat(invite: Invite, router: ReturnType<typeof useRouter>): Promise<void> {
  const session = await openSharedMessaging()
  const account = $account.get()
  const started = (await session.history(invite.inboxId, 1)).length > 0
  // The first message says who scanned, with the invite's code: the inviter's phone accepts the
  // chat at once and checks this name with Edge the same way.
  if (!started && account.status === 'ready') {
    await session.sendText(invite.inboxId, helloLink({ code: invite.code, handle: account.profile.handle }))
  }
  void refreshChats()
  router.replace({ params: { inbox: invite.inboxId }, pathname: '/chats/person' })
}

export function ChatsFeatureInvite({ invite }: { invite: Invite | null }) {
  const copy = useCopy(CHATS_COPY)
  const inviteCopy = useCopy(INVITE_COPY)
  const router = useRouter()
  const palette = usePalette()
  const [step, setStep] = useState<Step>(invite ? 'checking' : 'invalid')
  const [attempt, setAttempt] = useState(0)
  const [agreed, setAgreed] = useState(false)
  /** The question for a link from another app: my @name it would show, and whether Edge confirmed theirs. */
  const [ask, setAsk] = useState<{ me: string; nameChecked: boolean } | null>(null)
  const [scanned] = useState(() => invite !== null && wasScanned(invite))
  const leave = () => leaveToChats(router)

  // An invite that waited for sign-in is here now: it waits no longer.
  useEffect(() => {
    if (invite) forgetPendingInvite(invite)
  }, [invite])

  useEffect(() => {
    if (!invite) return
    let cancelled = false
    void (async () => {
      const session = await openSharedMessaging()
      if (cancelled) return
      if (invite.inboxId === session.inboxId) return setStep('own')
      const contact = await confirmName(invite.inboxId, invite.handle)
      if (cancelled) return
      const state = claimState(contact, invite.handle)
      if (state === 'refused') return setStep('refused')
      const started = (await session.history(invite.inboxId, 1)).length > 0
      if (cancelled) return
      // Only a hello tells the inviter who opened the invite: a link from another app waits for "Start chat".
      const account = $account.get()
      if (!started && !scanned && !agreed && account.status === 'ready') {
        setAsk({ me: selfView(account.profile).title, nameChecked: state === 'confirmed' })
        return setStep('ask')
      }
      setStep('opening')
      await openChat(invite, router)
    })().catch((error: unknown) => {
      // The technical reason goes to the device log only (B-09).
      console.warn('[invite] chat not opened:', formatError(error))
      if (!cancelled) setStep('failed')
    })
    return () => {
      cancelled = true
    }
  }, [agreed, attempt, invite, router, scanned])

  if ((step === 'ask' || (step === 'opening' && agreed)) && invite && ask) {
    return (
      <Screen header={<BackHeader label={copy.back} onPress={leave} />}>
        <Animated.View entering={FadeInDown.duration(motion.duration.slow)}>
          <Card level={3} style={styles.ask}>
            <Avatar label={initials(invite.handle)} seed={invite.handle} size={72} />
            <Txt align="center" variant="title2">{`@${invite.handle}`}</Txt>
            {ask.nameChecked ? (
              // Edge confirmed that this inbox is this @name's. Not a badge of the account.
              <View style={[styles.checked, { backgroundColor: palette.semantic.success.bg }]}>
                <Icon color={palette.semantic.success.fg} filled name="check-circle" size={16} />
                <Txt color={palette.semantic.success.fg} variant="footnote">
                  {inviteCopy.nameChecked}
                </Txt>
              </View>
            ) : (
              <View style={styles.unverified}>
                <Txt color={palette.mood.caution.text} variant="footnote">
                  {copy.nameNotChecked}
                </Txt>
                <InfoButton body={copy.nameInfo} size={16} title={copy.nameInfoTitle} />
              </View>
            )}
            <Txt align="center" style={styles.askLine} tone="secondary" variant="subhead">
              {inviteCopy.seenAs(ask.me)}
            </Txt>
            <View style={styles.askActions}>
              <Button
                icon="paper-plane-tilt"
                loading={step === 'opening'}
                onPress={() => {
                  setStep('opening')
                  setAgreed(true)
                }}
              >
                {copy.startChat}
              </Button>
              <Button kind="ghost" onPress={leave}>
                {inviteCopy.notNow}
              </Button>
            </View>
          </Card>
        </Animated.View>
      </Screen>
    )
  }

  const message: { title: string; body?: string; icon: 'warning-circle' | 'qr-code' } | null =
    step === 'checking' || step === 'opening' || step === 'ask'
      ? null
      : step === 'own'
        ? { body: copy.ownInviteBody, icon: 'qr-code', title: copy.ownInviteTitle }
        : step === 'refused' && invite
          ? { body: copy.inviteRefusedBody, icon: 'warning-circle', title: copy.inviteRefusedTitle(invite.handle) }
          : step === 'failed'
            ? { body: copy.checkConnection, icon: 'warning-circle', title: copy.notOpened }
            : { body: copy.notInviteBody, icon: 'warning-circle', title: copy.notInviteTitle }

  return (
    <Screen header={<BackHeader label={copy.back} onPress={leave} />}>
      {message ? (
        <Card style={styles.card}>
          <Icon
            color={message.icon === 'qr-code' ? palette.accentText : palette.mood.caution.text}
            filled
            name={message.icon}
            size={28}
          />
          <Txt variant="title3">{message.title}</Txt>
          {message.body ? (
            <Txt tone="secondary" variant="body">
              {message.body}
            </Txt>
          ) : null}
          {step === 'failed' ? (
            <Button
              icon="arrow-clockwise"
              kind="secondary"
              onPress={() => {
                setStep('checking')
                setAttempt((value) => value + 1)
              }}
            >
              {copy.tryAgain}
            </Button>
          ) : null}
          <Button kind="ghost" onPress={leave}>
            {copy.close}
          </Button>
        </Card>
      ) : (
        <Txt align="center" style={styles.checking} tone="secondary" variant="body">
          {copy.checkingInvite}
        </Txt>
      )}
    </Screen>
  )
}

function BackHeader({ label, onPress }: { label: string; onPress: () => void }) {
  return (
    <View style={styles.header}>
      <IconButton accessibilityLabel={label} icon="caret-left" onPress={onPress} />
    </View>
  )
}

const styles = StyleSheet.create({
  ask: { alignItems: 'center', gap: space[3], paddingBottom: space[4], paddingTop: space[8] },
  askActions: { alignSelf: 'stretch', gap: space[1], marginTop: space[2] },
  askLine: { marginTop: space[1] },
  card: { gap: space[3] },
  checked: {
    alignItems: 'center',
    borderRadius: radius.pill,
    flexDirection: 'row',
    gap: space[1],
    paddingHorizontal: space[3],
    paddingVertical: space[1],
  },
  checking: { paddingVertical: space[12] },
  header: { flexDirection: 'row', marginLeft: -space[2], paddingTop: space[1] },
  unverified: { alignItems: 'center', flexDirection: 'row', gap: space[1] },
})
