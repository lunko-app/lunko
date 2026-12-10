import { useStore } from '@nanostores/react'
import { useRouter } from 'expo-router'
import { atom } from 'nanostores'
import { useEffect, useState } from 'react'
import { Image, PixelRatio, Pressable, StyleSheet, View } from 'react-native'
import Animated, { FadeIn, useAnimatedStyle, useSharedValue, withSpring } from 'react-native-reanimated'

import { useAccount } from '@/features/account/data-access/account-store'
import { CHATS_COPY } from '@/features/chats/chats-copy'
import { myInviteCode } from '@/features/chats/data-access/chat-directory'
import {
  canCopy,
  canPickContact,
  canSendEmail,
  canSendSms,
  copyText,
  installedMessengers,
  type PickedPhone,
  pickPhone,
  sendEmail,
  sendSms,
  sendWhatsApp,
  shareText,
  type ShareTarget,
  whatsAppNumber,
} from '@/features/chats/data-access/invite-share'
import { INVITE_COPY, type InviteCopy } from '@/features/chats/invite-copy'
import { inviteCardThumb } from '@/features/chats/ui/invite-card-thumbs'
import { inviteUrl } from '@/features/chats/util/invite'
import { openSharedMessaging } from '@/features/messaging/data-access/shared-messaging'
import { formatError } from '@/features/wallet/util/format-error'
import { useCopy, useUiLanguage } from '@/i18n/language'
import { Avatar, initials } from '@/ui/avatar'
import { Button } from '@/ui/button'
import { Icon, type IconName } from '@/ui/icon'
import { motion, radius, space } from '@/ui/look'
import { InfoButton, Sheet, useSheetPalette } from '@/ui/sheet'
import { Txt } from '@/ui/text'

// «Invite to LUNKO» (T-212): one tap and the link is in a conversation. The messengers on this
// phone come first with their own icons, then SMS, e-mail, copy, the QR code and the system's
// share menu; one person can be picked from the contacts. The link opens a chat with the inviter,
// or the page to install LUNKO on a phone without it.

const $open = atom(false)

/** Opens the invite sheet from anywhere: the Chats button, an empty Chats, the Menu row. */
export function openInviteSheet(): void {
  $open.set(true)
}

/** The one invite sheet of the app, drawn once at the root. */
export function InviteSheetHost() {
  const open = useStore($open)
  return <InviteSheet onClose={() => $open.set(false)} open={open} />
}

const TILE_ICON = 56
const THUMB = { height: 52, width: 99 }

type Link = { status: 'loading' } | { status: 'ready'; url: string } | { status: 'failed' }

/** My invite link: my @name, my messaging inbox and today's code, in the page language. */
function useMyInviteLink(active: boolean): { link: Link; retry: () => void } {
  const account = useAccount()
  const language = useUiLanguage()
  const handle = account.status === 'ready' ? account.profile.handle : null
  const [link, setLink] = useState<Link>({ status: 'loading' })
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    if (!active || !handle) return
    let cancelled = false
    void Promise.all([openSharedMessaging(), myInviteCode()])
      .then(([session, code]) => {
        if (!cancelled)
          setLink({ status: 'ready', url: inviteUrl({ code, handle, inboxId: session.inboxId }, language) })
      })
      .catch((error: unknown) => {
        // The technical reason goes to the device log only (B-09).
        console.warn('[invite] link not made:', formatError(error))
        if (!cancelled) setLink({ status: 'failed' })
      })
    return () => {
      cancelled = true
    }
  }, [active, attempt, handle, language])

  return {
    link,
    retry: () => {
      setLink({ status: 'loading' })
      setAttempt((value) => value + 1)
    },
  }
}

function InviteSheet({ onClose, open }: { onClose: () => void; open: boolean }) {
  const copy = useCopy(INVITE_COPY)
  const chatsCopy = useCopy(CHATS_COPY)
  const language = useUiLanguage()
  const router = useRouter()
  const { link, retry } = useMyInviteLink(open)
  const [messengers, setMessengers] = useState<ShareTarget[]>([])
  const [person, setPerson] = useState<PickedPhone | null>(null)
  const [copied, setCopied] = useState(false)

  useEffect(() => {
    if (!open) return
    let cancelled = false
    void installedMessengers(PixelRatio.getPixelSizeForLayoutSize(TILE_ICON)).then((found) => {
      if (!cancelled) setMessengers(found)
    })
    return () => {
      cancelled = true
    }
  }, [open])

  // A fresh sheet each time: the person view and the «copied» mark do not outlive it.
  useEffect(() => {
    if (open) return
    const timer = setTimeout(() => {
      setPerson(null)
      setCopied(false)
    }, motion.duration.base)
    return () => clearTimeout(timer)
  }, [open])

  useEffect(() => {
    if (!copied) return
    const timer = setTimeout(() => setCopied(false), 1600)
    return () => clearTimeout(timer)
  }, [copied])

  const url = link.status === 'ready' ? link.url : null
  const message = url ? chatsCopy.shareText(url) : ''

  /** Hands the text to another app and closes the sheet: the person is on their way. */
  function handOff(send: () => Promise<void>) {
    if (!url) return
    send().catch((error: unknown) => console.warn('[invite] not sent:', formatError(error)))
    onClose()
  }

  const tiles: { key: string; label: string; icon?: IconName; image?: string; onPress: () => void }[] = [
    ...messengers.map((target) => ({
      image: target.icon,
      key: target.packageName,
      label: target.label,
      onPress: () => handOff(() => shareText(target.packageName, message, copy.emailSubject)),
    })),
    ...(canSendSms()
      ? [
          {
            icon: 'chat-text' as const,
            key: 'sms',
            label: copy.sms,
            onPress: () => handOff(() => sendSms(null, message)),
          },
        ]
      : []),
    ...(canSendEmail()
      ? [
          {
            icon: 'envelope' as const,
            key: 'email',
            label: copy.email,
            onPress: () => handOff(() => sendEmail(copy.emailSubject, message)),
          },
        ]
      : []),
    ...(canCopy
      ? [
          {
            icon: copied ? ('check' as const) : ('copy' as const),
            key: 'copy',
            label: copied ? copy.copied : copy.copy,
            onPress: () => {
              if (!url) return
              copyText(url).then(
                () => setCopied(true),
                (error: unknown) => console.warn('[invite] not copied:', formatError(error)),
              )
            },
          },
        ]
      : []),
    {
      icon: 'qr-code',
      key: 'qr',
      label: copy.qr,
      onPress: () => {
        onClose()
        router.push('/chats/qr')
      },
    },
    {
      icon: 'dots-three',
      key: 'more',
      label: copy.more,
      onPress: () => handOff(() => shareText(null, message, copy.emailSubject)),
    },
  ]

  return (
    <Sheet onClose={onClose} open={open}>
      {person && url ? (
        <PersonView
          copy={copy}
          message={message}
          onSent={onClose}
          person={person}
          prefix={chatsCopy.shareText('').trim()}
        />
      ) : (
        <>
          <View style={styles.header}>
            <Txt accessibilityRole="header" style={styles.flex} variant="title3">
              {copy.title}
            </Txt>
            <InfoButton body={copy.info} title={copy.infoTitle} />
          </View>
          <Preview copy={copy} language={language} />
          {link.status === 'failed' ? (
            <View style={styles.failed}>
              <SheetText tone="secondary" variant="subhead">
                {copy.notReady}
              </SheetText>
              <Button icon="arrow-clockwise" kind="secondary" onPress={retry} size="small">
                {copy.tryAgain}
              </Button>
            </View>
          ) : (
            <View accessibilityRole="list" style={styles.grid}>
              {tiles.map((tile) => (
                <Tile
                  disabled={!url}
                  icon={tile.icon}
                  image={tile.image}
                  key={tile.key}
                  label={tile.label}
                  onPress={tile.onPress}
                />
              ))}
            </View>
          )}
          {canPickContact ? (
            <ContactRow
              disabled={!url}
              onPress={() => {
                pickPhone().then(
                  (picked) => {
                    if (picked) setPerson(picked)
                  },
                  (error: unknown) => console.warn('[invite] contact not picked:', formatError(error)),
                )
              }}
              title={copy.pickContact}
            />
          ) : null}
        </>
      )}
    </Sheet>
  )
}

/** Text in the sheet's own palette (a sheet can be the dark room on a Daylight screen). */
function SheetText({
  children,
  fit,
  numberOfLines,
  tone,
  variant,
}: {
  children: string
  /** Shrinks a little instead of losing its end, for words that must be read whole at a large font. */
  fit?: boolean
  numberOfLines?: number
  tone: 'primary' | 'secondary' | 'tertiary' | 'accent'
  variant: 'title3' | 'bodyStrong' | 'body' | 'subhead' | 'footnote' | 'caption'
}) {
  const palette = useSheetPalette()
  const color = {
    accent: palette.accentText,
    primary: palette.text,
    secondary: palette.text2,
    tertiary: palette.text3,
  }[tone]
  return (
    <Txt
      adjustsFontSizeToFit={fit}
      color={color}
      minimumFontScale={fit ? 0.8 : undefined}
      numberOfLines={numberOfLines}
      variant={variant}
    >
      {children}
    </Txt>
  )
}

/** How the friend will see the link: the card our page shows in a messenger, in the inviter's language. */
function Preview({ copy, language }: { copy: InviteCopy; language: string }) {
  const palette = useSheetPalette()
  return (
    <View style={[styles.preview, { backgroundColor: palette.sunken, borderColor: palette.border }]}>
      <Image accessibilityIgnoresInvertColors source={inviteCardThumb(language)} style={styles.thumb} />
      <View style={styles.flex}>
        <SheetText fit numberOfLines={1} tone="secondary" variant="subhead">
          {copy.previewHint}
        </SheetText>
      </View>
    </View>
  )
}

const AnimatedPressable = Animated.createAnimatedComponent(Pressable)

function Tile({
  disabled,
  icon,
  image,
  label,
  onPress,
}: {
  disabled: boolean
  icon?: IconName
  image?: string
  label: string
  onPress: () => void
}) {
  const palette = useSheetPalette()
  const scale = useSharedValue(1)
  const pressStyle = useAnimatedStyle(() => ({ transform: [{ scale: scale.value }] }))
  return (
    <AnimatedPressable
      accessibilityLabel={label}
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      onPressIn={() => scale.set(withSpring(0.92, motion.spring.snappy))}
      onPressOut={() => scale.set(withSpring(1, motion.spring.snappy))}
      style={[styles.tile, { opacity: disabled ? 0.5 : 1 }, pressStyle]}
    >
      {image ? (
        // A launcher icon carries its own inset and, on some phones, a faint frame: it fills a round
        // window a little larger than itself, so only the icon's own shape shows.
        <View style={styles.tileImageWindow}>
          <Image accessibilityIgnoresInvertColors source={{ uri: image }} style={styles.tileImage} />
        </View>
      ) : (
        <Animated.View
          entering={FadeIn.duration(motion.duration.fast)}
          key={icon}
          style={[styles.tileIcon, { backgroundColor: palette.accentTint }]}
        >
          {icon ? <Icon color={palette.accentText} name={icon} size={26} /> : null}
        </Animated.View>
      )}
      <Txt
        adjustsFontSizeToFit
        align="center"
        color={palette.text}
        minimumFontScale={0.75}
        numberOfLines={1}
        variant="footnote"
      >
        {label}
      </Txt>
    </AnimatedPressable>
  )
}

function ContactRow({ disabled, onPress, title }: { disabled: boolean; onPress: () => void; title: string }) {
  const palette = useSheetPalette()
  return (
    <Pressable
      accessibilityLabel={title}
      accessibilityRole="button"
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.contactRow,
        {
          backgroundColor: pressed ? palette.sunken : palette.surface,
          borderColor: palette.border,
          opacity: disabled ? 0.5 : 1,
        },
      ]}
    >
      <View style={[styles.contactIcon, { backgroundColor: palette.accentTint }]}>
        <Icon color={palette.accentText} name="address-book" size={22} />
      </View>
      <View style={styles.flex}>
        <SheetText fit numberOfLines={1} tone="primary" variant="bodyStrong">
          {title}
        </SheetText>
      </View>
      <Icon color={palette.text3} name="caret-right" size={18} />
    </Pressable>
  )
}

/** One person from the contacts: their name and number, the message, and one tap to send it. */
function PersonView({
  copy,
  message,
  onSent,
  person,
  prefix,
}: {
  copy: InviteCopy
  message: string
  onSent: () => void
  person: PickedPhone
  prefix: string
}) {
  const palette = useSheetPalette()
  const name = person.name || person.phone
  const type = person.type === 'other' ? null : copy.phoneType[person.type]
  const whatsApp = whatsAppNumber(person.phone)

  function send(action: () => Promise<void>) {
    action().catch((error: unknown) => console.warn('[invite] not sent:', formatError(error)))
    onSent()
  }

  return (
    <Animated.View entering={FadeIn.duration(motion.duration.base)} style={styles.person}>
      <View style={styles.personHead}>
        <Avatar label={initials(name)} seed={name} size={56} />
        <View style={styles.flex}>
          <SheetText numberOfLines={1} tone="primary" variant="title3">
            {name}
          </SheetText>
          <SheetText numberOfLines={1} tone="secondary" variant="subhead">
            {type ? `${type} · ${person.phone}` : person.phone}
          </SheetText>
        </View>
      </View>
      <SheetText tone="tertiary" variant="caption">
        {copy.message.toLocaleUpperCase()}
      </SheetText>
      <View style={[styles.bubble, { backgroundColor: palette.accentTint }]}>
        <SheetText tone="primary" variant="body">
          {prefix}
        </SheetText>
        <View style={[styles.linkChip, { backgroundColor: palette.surface }]}>
          <Icon color={palette.accentText} name="link" size={18} />
          <SheetText numberOfLines={1} tone="accent" variant="subhead">
            {copy.previewTitle}
          </SheetText>
        </View>
      </View>
      <Button icon="chat-text" onPress={() => send(() => sendSms(person.phone, message))}>
        {copy.sendSms}
      </Button>
      {whatsApp ? (
        <Button kind="secondary" onPress={() => send(() => sendWhatsApp(whatsApp, message))}>
          {copy.sendWhatsApp}
        </Button>
      ) : null}
    </Animated.View>
  )
}

const styles = StyleSheet.create({
  bubble: { alignSelf: 'stretch', borderRadius: radius.bubble, gap: space[2], padding: space[4] },
  contactIcon: { alignItems: 'center', borderRadius: radius.sm, height: 40, justifyContent: 'center', width: 40 },
  contactRow: {
    alignItems: 'center',
    borderRadius: radius.card,
    borderWidth: 1,
    flexDirection: 'row',
    gap: space[3],
    minHeight: 64,
    paddingHorizontal: space[4],
    paddingVertical: space[3],
  },
  failed: { alignItems: 'flex-start', gap: space[3], paddingVertical: space[2] },
  flex: { flex: 1, gap: 2 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', marginHorizontal: -space[1], rowGap: space[4] },
  header: { alignItems: 'flex-start', flexDirection: 'row', gap: space[3] },
  linkChip: {
    alignItems: 'center',
    alignSelf: 'flex-start',
    borderRadius: radius.sm,
    flexDirection: 'row',
    gap: space[2],
    paddingHorizontal: space[3],
    paddingVertical: space[2],
  },
  person: { gap: space[4] },
  personHead: { alignItems: 'center', flexDirection: 'row', gap: space[3] },
  preview: {
    alignItems: 'center',
    borderRadius: radius.card,
    borderWidth: 1,
    flexDirection: 'row',
    gap: space[3],
    padding: space[2],
    paddingRight: space[4],
  },
  thumb: { borderRadius: radius.xs, height: THUMB.height, width: THUMB.width },
  tile: { alignItems: 'center', gap: space[2], paddingHorizontal: space[1], width: '25%' },
  tileIcon: {
    alignItems: 'center',
    borderRadius: TILE_ICON / 2,
    height: TILE_ICON,
    justifyContent: 'center',
    width: TILE_ICON,
  },
  tileImage: { height: TILE_ICON * 1.1, width: TILE_ICON * 1.1 },
  tileImageWindow: {
    alignItems: 'center',
    borderRadius: TILE_ICON / 2,
    height: TILE_ICON,
    justifyContent: 'center',
    overflow: 'hidden',
    width: TILE_ICON,
  },
})
