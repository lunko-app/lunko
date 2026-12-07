import Constants from 'expo-constants'
import { useRouter } from 'expo-router'
import { StyleSheet, View } from 'react-native'

import { useAccount } from '@/features/account/data-access/account-store'
import { DevSecretTaps, DevSettingsLinks } from '@/features/dev/dev-gate'
import { MyLunkoCard } from '@/features/my-lunko/ui/my-lunko-card'
import { SETTINGS_COPY } from '@/features/settings/settings-copy'
import { SettingsUiLook } from '@/features/settings/ui/settings-ui-look'
import { useCopy } from '@/i18n/language'
import { Avatar, initials } from '@/ui/avatar'
import { Icon } from '@/ui/icon'
import { radius, space, usePalette } from '@/ui/look'
import { Row } from '@/ui/row'
import { Card, Screen } from '@/ui/surface'
import { Txt } from '@/ui/text'

// The Me tab (P-03): the person, "My LUNKO", the look and the rest of the settings.

export function SettingsFeatureEntry() {
  const copy = useCopy(SETTINGS_COPY)
  const palette = usePalette()
  const router = useRouter()
  const account = useAccount()
  const profile = account.status === 'ready' ? account.profile : null
  const appVersion = Constants.expoConfig?.version ?? ''

  return (
    <Screen title={copy.title}>
      {profile ? (
        <Card style={styles.profile}>
          <Avatar label={initials(profile.displayName || profile.handle)} seed={profile.handle} size={56} />
          <View style={styles.flex}>
            <Txt numberOfLines={1} variant="title3">
              {profile.displayName || `@${profile.handle}`}
            </Txt>
            <Txt numberOfLines={1} tone="secondary" variant="subhead">
              @{profile.handle}
            </Txt>
          </View>
        </Card>
      ) : null}
      <MyLunkoCard />
      <SettingsUiLook />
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
          title={copy.about}
        />
      </Card>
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
  profile: { alignItems: 'center', flexDirection: 'row', gap: space[4] },
  rowIcon: { alignItems: 'center', borderRadius: radius.sm, height: 40, justifyContent: 'center', width: 40 },
  version: { paddingVertical: space[3] },
})
