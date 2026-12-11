import Constants from 'expo-constants'
import { useRouter } from 'expo-router'
import { useState } from 'react'
import { Linking, Pressable, StyleSheet, View } from 'react-native'

import { useAccount } from '@/features/account/data-access/account-store'
import { CHATS_COPY } from '@/features/chats/chats-copy'
import { openInviteSheet } from '@/features/chats/chats-feature-invite-sheet'
import { INVITE_COPY } from '@/features/chats/invite-copy'
import { selfView } from '@/features/chats/util/display-name'
import { languageOwnName } from '@/features/chats/util/reader-language'
import { ClusterUiPracticeSwitch } from '@/features/cluster/ui/cluster-ui-practice-switch'
import { DevSecretTaps, DevSettingsLinks } from '@/features/dev/dev-gate'
import { FEEDBACK_COPY } from '@/features/feedback/feedback-copy'
import { useFeatures } from '@/features/my-lunko/data-access/features-store'
import { MyLunkoCard } from '@/features/my-lunko/ui/my-lunko-card'
import { SAFETY_COPY } from '@/features/safety/safety-copy'
import { SETTINGS_COPY } from '@/features/settings/settings-copy'
import { SettingsUiFriendsName } from '@/features/settings/ui/settings-ui-friends-name'
import { SettingsUiLook } from '@/features/settings/ui/settings-ui-look'
import { NAME_LEAST_SHRINK, nameUnderPicture } from '@/features/settings/util/profile-card'
import { fiatLabel } from '@/i18n/currency'
import { useCurrency } from '@/i18n/currency-store'
import { useCopy, useUiLanguage } from '@/i18n/language'
import { legalUrl } from '@/i18n/legal-urls'
import { Avatar, initials } from '@/ui/avatar'
import { IconButton } from '@/ui/button'
import { Icon } from '@/ui/icon'
import { radius, space, usePalette } from '@/ui/look'
import { Row } from '@/ui/row'
import { Card, Screen } from '@/ui/surface'
import { Txt, useLargeText } from '@/ui/text'

// The Menu tab (P-03, C-97): the person and their QR code, "Invite a friend", "My LUNKO", Practice money while
// Money is on (S-15), the look, the language and the currency (G-12) and the rest of the settings.

export function SettingsFeatureEntry() {
  const copy = useCopy(SETTINGS_COPY)
  const uiLanguage = useUiLanguage()
  const chatsCopy = useCopy(CHATS_COPY)
  const inviteCopy = useCopy(INVITE_COPY)
  const safetyCopy = useCopy(SAFETY_COPY)
  const feedbackCopy = useCopy(FEEDBACK_COPY)
  const palette = usePalette()
  const router = useRouter()
  const account = useAccount()
  const features = useFeatures()
  const profile = account.status === 'ready' ? account.profile : null
  const currency = useCurrency()
  const me = profile ? selfView(profile) : null
  const largeText = useLargeText()
  const under = me ? nameUnderPicture(me, largeText) : false
  const [naming, setNaming] = useState(false)
  const appVersion = Constants.expoConfig?.version ?? ''

  return (
    <Screen title={copy.title}>
      {profile && me ? (
        <Card style={under ? styles.profileUnder : styles.profile}>
          {/* How friends see me: my name with the @name under it, or the @name once (C-135). A tap
              changes the name; the pencil says so without a word (T-216). A long name or large text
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
          {/* My QR code: a friend scans it and a chat opens at once (SOCIAL «QR при зустрічі»). */}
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
      {profile ? (
        <Card padded={false} style={styles.links}>
          {/* The first row of Menu: the same «Invite» as in Chats (T-212). */}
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
      <MyLunkoCard />
      {features.money ? <ClusterUiPracticeSwitch /> : null}
      <SettingsUiLook />
      {/* The language chats are translated into and the app speaks, in its own name, and the currency of every
          «≈» (G-12, C-139). */}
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
        {/* Feedback goes signed by the device key of an account, so it needs a @name (P-24). */}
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
  version: { paddingVertical: space[3] },
})
