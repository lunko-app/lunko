import { useFocusEffect, useRouter } from 'expo-router'
import { useCallback, useEffect, useState } from 'react'
import { ActivityIndicator, AppState, StyleSheet, View } from 'react-native'

import { screenShield } from '@/adapters/screen-shield'
import { useAccount } from '@/features/account/data-access/account-store'
import { readRecoveryCode } from '@/features/account/data-access/recovery-key'
import { RECOVERY_COPY } from '@/features/account/recovery-copy'
import { AccountUiRecoveryCode } from '@/features/account/ui/account-ui-recovery-code'
import { requireUnlock } from '@/features/lock/data-access/lock-gate'
import { CHATS_COPY } from '@/features/chats/chats-copy'
import { useCopy } from '@/i18n/language'
import { Button, IconButton } from '@/ui/button'
import { Icon } from '@/ui/icon'
import { space, usePalette } from '@/ui/look'
import { InfoButton } from '@/ui/sheet'
import { Card, Screen } from '@/ui/surface'
import { Txt } from '@/ui/text'

// Menu › Recovery key: the same key the person saw after sign-up, for accounts made before it was
// shown too. It stays covered until a tap, and the screen is kept out of screenshots, recordings and
// the app switcher while it is on view. Another tab keeps this screen in its stack: the key covers
// itself again there, and when the app goes to the background.

type Shown = { status: 'covered' } | { status: 'reading' } | { status: 'shown'; code: string } | { status: 'failed' }

const SHIELD_TAG = 'screen:recovery-key-menu'

export function SettingsFeatureRecoveryKey() {
  const copy = useCopy(RECOVERY_COPY)
  const chatsCopy = useCopy(CHATS_COPY)
  const palette = usePalette()
  const router = useRouter()
  const account = useAccount()
  const [shown, setShown] = useState<Shown>({ status: 'covered' })
  const handle = account.status === 'ready' ? account.profile.handle : null

  useFocusEffect(
    useCallback(() => {
      screenShield.acquire(SHIELD_TAG)
      return () => {
        screenShield.release(SHIELD_TAG)
        setShown({ status: 'covered' })
      }
    }, []),
  )
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => {
      if (state !== 'active') setShown({ status: 'covered' })
    })
    return () => subscription.remove()
  }, [])

  async function show() {
    // With the app lock on, the key shows only after an unlock.
    if (!(await requireUnlock('key'))) return
    setShown({ status: 'reading' })
    try {
      const code = await readRecoveryCode()
      setShown(code ? { code, status: 'shown' } : { status: 'failed' })
    } catch {
      setShown({ status: 'failed' })
    }
  }

  return (
    <Screen
      header={
        <View style={styles.header}>
          <IconButton accessibilityLabel={chatsCopy.back} icon="caret-left" onPress={() => router.back()} />
          <Txt accessibilityRole="header" numberOfLines={1} style={styles.title} variant="title2">
            {copy.title}
          </Txt>
          <InfoButton body={copy.info} title={copy.title} />
        </View>
      }
    >
      {handle ? (
        <Txt tone="secondary" variant="subhead">
          {copy.keyLead(handle)}
        </Txt>
      ) : null}
      {shown.status === 'shown' && handle ? (
        <AccountUiRecoveryCode code={shown.code} handle={handle} />
      ) : (
        <Card style={styles.covered}>
          <Icon color={palette.text3} name="key" size={28} />
          {shown.status === 'reading' ? <ActivityIndicator color={palette.text3} /> : null}
          {shown.status === 'failed' ? (
            <Txt align="center" color={palette.semantic.warning.fg} variant="subhead">
              {copy.readFailed}
            </Txt>
          ) : null}
        </Card>
      )}
      {shown.status === 'shown' ? (
        <Button icon="eye-slash" kind="secondary" onPress={() => setShown({ status: 'covered' })}>
          {copy.hide}
        </Button>
      ) : (
        <Button disabled={shown.status === 'reading' || !handle} icon="eye" onPress={() => void show()}>
          {copy.show}
        </Button>
      )}
    </Screen>
  )
}

const styles = StyleSheet.create({
  covered: { alignItems: 'center', gap: space[3], justifyContent: 'center', minHeight: 160 },
  header: { alignItems: 'center', flexDirection: 'row', gap: space[1], marginLeft: -space[2], paddingTop: space[1] },
  title: { flex: 1 },
})
