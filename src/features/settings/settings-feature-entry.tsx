import { useStore } from '@nanostores/react'
import Constants from 'expo-constants'
import { useRouter } from 'expo-router'
import { useState } from 'react'
import { Linking, Pressable, StyleSheet, View } from 'react-native'

import { useAccount } from '@/features/account/data-access/account-store'
import { DEVICES_COPY } from '@/features/account/devices-copy'
import { RECOVERY_COPY } from '@/features/account/recovery-copy'
import { CHATS_COPY } from '@/features/chats/chats-copy'
import { openInviteSheet } from '@/features/chats/chats-feature-invite-sheet'
import { useUnreadChatsCount } from '@/features/chats/data-access/unread-count'
import { INVITE_COPY } from '@/features/chats/invite-copy'
import { ChatsUiFindableRow } from '@/features/chats/ui/chats-ui-findable-row'
import { selfView } from '@/features/chats/util/display-name'
import { languageOwnName } from '@/features/chats/util/reader-language'
import { ClusterUiPracticeSwitch } from '@/features/cluster/ui/cluster-ui-practice-switch'
import { DevSecretTaps, DevSettingsLinks } from '@/features/dev/dev-gate'
import { FEEDBACK_COPY } from '@/features/feedback/feedback-copy'
import { $lockState } from '@/features/lock/data-access/lock-session'
import { LOCK_COPY } from '@/features/lock/lock-copy'
import { applyMode, useFeatures } from '@/features/my-lunko/data-access/features-store'
import {
  setChatDeckView,
  useHiddenLayoutEntries,
  useRearrangeMode,
  useResolvedBar,
} from '@/features/my-lunko/data-access/layout-store'
import { MY_LUNKO_COPY } from '@/features/my-lunko/my-lunko-copy'
import { MyLunkoCard } from '@/features/my-lunko/ui/my-lunko-card'
import { HiddenItemsSheet, RearrangeTopBar } from '@/features/my-lunko/ui/rearrange-chrome'
import type { SecondarySection } from '@/features/my-lunko/util/layout'
import { NotificationRow } from '@/features/notifications/notification-row'
import { SAFETY_COPY } from '@/features/safety/safety-copy'
import { SETTINGS_COPY } from '@/features/settings/settings-copy'
import { SettingsUiFriendsName } from '@/features/settings/ui/settings-ui-friends-name'
import { NAME_LEAST_SHRINK, nameUnderPicture } from '@/features/settings/util/profile-card'
import { fiatLabel } from '@/i18n/currency'
import { useCurrency } from '@/i18n/currency-store'
import { useCopy, useUiLanguage } from '@/i18n/language'
import { legalUrl } from '@/i18n/legal-urls'
import { Avatar, initials } from '@/ui/avatar'
import { Button, IconButton } from '@/ui/button'
import { Icon, type IconName } from '@/ui/icon'
import { radius, space, usePalette } from '@/ui/look'
import { Row } from '@/ui/row'
import { Card, Screen } from '@/ui/surface'
import { Txt, useLargeText } from '@/ui/text'

// The Menu tab: the person and their QR code, "Invite a friend", "My LUNKO", Practice money while
// Money is on, the look, the language and the currency and the rest of the settings.

export function SettingsFeatureEntry() {
  const copy = useCopy(SETTINGS_COPY)
  const uiLanguage = useUiLanguage()
  const chatsCopy = useCopy(CHATS_COPY)
  const inviteCopy = useCopy(INVITE_COPY)
  const safetyCopy = useCopy(SAFETY_COPY)
  const feedbackCopy = useCopy(FEEDBACK_COPY)
  const myCopy = useCopy(MY_LUNKO_COPY)
  const recoveryCopy = useCopy(RECOVERY_COPY)
  const devicesCopy = useCopy(DEVICES_COPY)
  const lockCopy = useCopy(LOCK_COPY)
  const lockState = useStore($lockState)
  const palette = usePalette()
  const router = useRouter()
  const account = useAccount()
  const features = useFeatures()
  const resolvedBar = useResolvedBar()
  const rearrangeMode = useRearrangeMode()
  const hiddenEntries = useHiddenLayoutEntries()
  const unreadChats = useUnreadChatsCount()
  const profile = account.status === 'ready' ? account.profile : null
  const currency = useCurrency()
  const me = profile ? selfView(profile) : null
  const largeText = useLargeText()
  const under = me ? nameUnderPicture(me, largeText) : false
  const [naming, setNaming] = useState(false)
  const [hiddenOpen, setHiddenOpen] = useState(false)
  const appVersion = Constants.expoConfig?.version ?? ''

  return (
    <Screen header={rearrangeMode ? <RearrangeTopBar /> : undefined} title={rearrangeMode ? undefined : copy.title}>
      {rearrangeMode ? (
        <Card level={1}>
          <Txt tone="secondary" variant="subhead">
            {myCopy.rearrange.menuFixedNote}
          </Txt>
        </Card>
      ) : null}
      {profile && me ? (
        <Card style={under ? styles.profileUnder : styles.profile}>
          {/* How friends see me: my name with the @name under it, or the @name once. A tap
              changes the name; the pencil says so without a word. A long name or large text
              goes under the picture, across the card: up to two lines, never "…" (util/profile-card). */}
          <Pressable
            accessibilityLabel={copy.friendsName.edit}
            accessibilityRole="button"
            onPress={() => setNaming(true)}
            style={({ pressed }) => [under ? styles.meUnder : styles.me, pressed ? styles.pressed : null]}
          >
            <Avatar label={initials(me.title)} seed={profile.handle} size={56} />
            <View style={under ? styles.names : styles.flex}>
              <View style={styles.nameRow}>
                <Txt
                  adjustsFontSizeToFit
                  minimumFontScale={NAME_LEAST_SHRINK}
                  numberOfLines={2}
                  style={styles.shrink}
                  variant="title3"
                >
                  {me.title}
                </Txt>
                <Icon color={palette.text3} name="pencil-simple" size={16} />
              </View>
              {me.handleLine ? (
                <Txt
                  adjustsFontSizeToFit
                  minimumFontScale={NAME_LEAST_SHRINK}
                  numberOfLines={1}
                  tone="secondary"
                  variant="subhead"
                >
                  {me.handleLine}
                </Txt>
              ) : null}
            </View>
          </Pressable>
          {/* My QR code: a friend scans it and a chat opens at once. */}
          <View style={under ? styles.qrCorner : null}>
            <IconButton
              accessibilityLabel={chatsCopy.myQr}
              icon="qr-code"
              onPress={() => router.push('/settings/qr')}
              tinted
            />
          </View>
          <SettingsUiFriendsName onClose={() => setNaming(false)} open={naming} profile={profile} />
        </Card>
      ) : null}
      <MyLunkoCard />
      {hiddenEntries.length > 0 ? (
        <Card padded={false} style={styles.links}>
          <Row
            chevron
            leading={
              <View style={[styles.rowIcon, { backgroundColor: palette.accentTint }]}>
                <Icon color={palette.accentText} name="eye-slash" size={20} />
              </View>
            }
            onPress={() => setHiddenOpen(true)}
            subtitle={myCopy.rearrange.hiddenCount(hiddenEntries.length)}
            subtitleLines={0}
            title={myCopy.rearrange.hiddenTitle}
            titleLines={2}
          />
        </Card>
      ) : null}
      <HiddenItemsSheet onClose={() => setHiddenOpen(false)} open={hiddenOpen} />
      {/* The recovery key, right after My LUNKO in Menu's fixed order: it brings the @name back on a new phone. */}
      {profile ? (
        <Card padded={false} style={styles.links}>
          <Row
            chevron
            leading={
              <View style={[styles.rowIcon, { backgroundColor: palette.accentTint }]}>
                <Icon color={palette.accentText} name="key" size={20} />
              </View>
            }
            onPress={() => router.push('/settings/recovery-key')}
            subtitle={recoveryCopy.menuHint}
            subtitleLines={0}
            title={recoveryCopy.title}
            titleLines={2}
          />
          {/* The account's devices, beside the key that revokes them. */}
          <Row
            chevron
            leading={
              <View style={[styles.rowIcon, { backgroundColor: palette.accentTint }]}>
                <Icon color={palette.accentText} name="devices" size={20} />
              </View>
            }
            onPress={() => router.push('/settings/devices')}
            subtitle={devicesCopy.menuHint}
            subtitleLines={0}
            title={devicesCopy.title}
            titleLines={2}
          />
          {/* The app lock sits beside the recovery key: the duress PIN inside it leans on the key. */}
          <Row
            chevron
            leading={
              <View style={[styles.rowIcon, { backgroundColor: palette.accentTint }]}>
                <Icon color={palette.accentText} name="lock" size={20} />
              </View>
            }
            onPress={() => router.push('/settings/lock')}
            subtitle={lockState.on ? (lockState.bio ? lockCopy.stateBio : lockCopy.statePin) : lockCopy.stateOff}
            subtitleLines={0}
            title={lockCopy.menuRow}
            titleLines={2}
          />
        </Card>
      ) : null}
      {resolvedBar.chatsInMenu ? (
        <Card style={styles.walletChatsCard}>
          <Row
            chevron
            leading={
              <View style={[styles.rowIcon, { backgroundColor: palette.accentTint }]}>
                <Icon color={palette.accentText} name="chats-circle" size={20} />
              </View>
            }
            onPress={() => {
              setChatDeckView('all')
              router.navigate('/chats')
            }}
            subtitle={unreadChats > 0 ? myCopy.walletOnly.newMessages(unreadChats) : myCopy.walletOnly.openChats}
            subtitleColor={unreadChats > 0 ? palette.accentText : undefined}
            subtitleLines={0}
            title={copy.tabs.chats}
            titleLines={2}
            titleAccessory={
              unreadChats > 0 ? (
                <View style={[styles.unreadPill, { backgroundColor: palette.danger }]}>
                  <Txt color={palette.onDanger} tabular variant="caption" weight={700}>
                    {String(unreadChats)}
                  </Txt>
                </View>
              ) : undefined
            }
          />
          <Button icon="arrow-up-right" kind="secondary" onPress={() => applyMode('market')} size="small">
            {myCopy.walletOnly.returnToBar}
          </Button>
        </Card>
      ) : null}
      {resolvedBar.menuSections.length > 0 ? (
        <Card padded={false} style={styles.links}>
          {resolvedBar.menuSections.map((sec: SecondarySection) => {
            const secIcon: IconName =
              sec === 'market'
                ? 'chart-line-up'
                : sec === 'moments'
                  ? 'sparkle'
                  : sec === 'channels'
                    ? 'megaphone'
                    : sec === 'rooms'
                      ? 'microphone'
                      : 'bookmark-simple'
            return (
              <Row
                chevron
                key={sec}
                leading={
                  <View style={[styles.rowIcon, { backgroundColor: palette.accentTint }]}>
                    <Icon color={palette.accentText} name={secIcon} size={20} />
                  </View>
                }
                onPress={() => {
                  if (sec === 'market') {
                    router.push('/market')
                    return
                  }
                  setChatDeckView(sec)
                  router.navigate('/chats')
                }}
                title={myCopy.sections[sec].title}
                titleLines={2}
              />
            )
          })}
        </Card>
      ) : null}
      {profile ? (
        <Card padded={false} style={styles.links}>
          {/* «Invite»: the same invite sheet as in Chats. */}
          <Row
            chevron
            leading={
              <View style={[styles.rowIcon, { backgroundColor: palette.accentTint }]}>
                <Icon color={palette.accentText} name="user-plus" size={20} />
              </View>
            }
            onPress={openInviteSheet}
            title={inviteCopy.inviteFriend}
            titleLines={2}
          />
        </Card>
      ) : null}
      {features.money ? <ClusterUiPracticeSwitch /> : null}
      {/* The language chats are translated into and the app speaks, in its own name, and the currency of every
          «≈». */}
      <Card padded={false} style={styles.links}>
        {profile ? (
          <Row
            chevron
            leading={
              <View style={[styles.rowIcon, { backgroundColor: palette.sunken }]}>
                <Icon color={palette.text2} name="translate" size={20} />
              </View>
            }
            onPress={() => router.push('/settings/language')}
            subtitle={languageOwnName(profile.language)}
            subtitleLines={0}
            title={copy.language}
            titleLines={2}
          />
        ) : null}
        <Row
          chevron
          leading={
            <View style={[styles.rowIcon, { backgroundColor: palette.sunken }]}>
              <Icon color={palette.text2} name="coins" size={20} />
            </View>
          }
          onPress={() => router.push('/settings/currency')}
          subtitle={fiatLabel(currency)}
          subtitleLines={0}
          title={copy.currency}
          titleLines={2}
        />
      </Card>
      <Card padded={false} style={styles.links}>
        <Row
          chevron
          leading={
            <View style={[styles.rowIcon, { backgroundColor: palette.sunken }]}>
              <Icon color={palette.text2} name="info" size={20} />
            </View>
          }
          onPress={() => router.push('/settings/about')}
          subtitle={copy.aboutHint}
          subtitleLines={0}
          title={copy.about}
          titleLines={2}
        />
        <Row
          chevron
          leading={
            <View style={[styles.rowIcon, { backgroundColor: palette.sunken }]}>
              <Icon color={palette.text2} name="list-checks" size={20} />
            </View>
          }
          onPress={() => void Linking.openURL(legalUrl('terms', uiLanguage))}
          title={copy.terms}
          titleLines={2}
        />
        <Row
          chevron
          leading={
            <View style={[styles.rowIcon, { backgroundColor: palette.sunken }]}>
              <Icon color={palette.text2} name="shield-check" size={20} />
            </View>
          }
          onPress={() => void Linking.openURL(legalUrl('privacy', uiLanguage))}
          title={copy.privacyPolicy}
          titleLines={2}
        />
        {/* Feedback goes signed by the device key of an account, so it needs a @name. */}
        {profile ? (
          <Row
            chevron
            leading={
              <View style={[styles.rowIcon, { backgroundColor: palette.accentTint }]}>
                <Icon color={palette.accentText} name="megaphone" size={20} />
              </View>
            }
            onPress={() => router.push('/settings/feedback')}
            subtitle={feedbackCopy.menuHint}
            subtitleLines={0}
            title={feedbackCopy.menu}
            titleLines={2}
          />
        ) : null}
      </Card>
      {profile ? (
        <Card padded={false} style={styles.links}>
          {/* Who can reach me: found by exact @name only when I turn it on, and the people I blocked. */}
          <NotificationRow />
          <ChatsUiFindableRow />
          <Row
            chevron
            leading={
              <View style={[styles.rowIcon, { backgroundColor: palette.sunken }]}>
                <Icon color={palette.text2} name="eye-slash" size={20} />
              </View>
            }
            onPress={() => router.push('/settings/blocked')}
            subtitle={safetyCopy.blockedHint}
            subtitleLines={0}
            title={safetyCopy.blocked}
            titleLines={2}
          />
          <Row
            chevron
            leading={
              <View style={[styles.rowIcon, { backgroundColor: palette.mood.danger.tint }]}>
                <Icon color={palette.mood.danger.text} name="trash" size={20} />
              </View>
            }
            onPress={() => router.push('/settings/delete-account')}
            subtitle={safetyCopy.deleteHint}
            subtitleLines={0}
            title={safetyCopy.deleteAccount}
            titleLines={2}
          />
        </Card>
      ) : null}
      <DevSettingsLinks />
      <DevSecretTaps>
        <Txt align="center" style={styles.version} tone="tertiary" variant="footnote">
          {`LUNKO ${appVersion}`.trim()}
        </Txt>
      </DevSecretTaps>
    </Screen>
  )
}

const styles = StyleSheet.create({
  flex: { flex: 1, gap: 2 },
  links: { paddingHorizontal: space[4] },
  me: { alignItems: 'center', flex: 1, flexDirection: 'row', gap: space[4] },
  meUnder: { alignItems: 'flex-start', gap: space[3] },
  names: { alignSelf: 'stretch', gap: 2 },
  nameRow: { alignItems: 'center', flexDirection: 'row', gap: space[2] },
  pressed: { opacity: 0.6 },
  profile: { alignItems: 'center', flexDirection: 'row', gap: space[4] },
  profileUnder: { gap: space[4] },
  /** Beside the picture, in the card's top corner, while the name goes under it. */
  qrCorner: { position: 'absolute', right: space.cardPadding, top: space.cardPadding + 4 },
  rowIcon: { alignItems: 'center', borderRadius: radius.sm, height: 40, justifyContent: 'center', width: 40 },
  shrink: { flexShrink: 1 },
  unreadPill: {
    alignItems: 'center',
    borderRadius: radius.pill,
    minWidth: 22,
    paddingHorizontal: 6,
    paddingVertical: 1,
  },
  version: { paddingVertical: space[3] },
  walletChatsCard: { gap: space[2] },
})
