import { useQueryClient } from '@tanstack/react-query'
import { useMobileWallet } from '@/adapters/wallet'
import { useRouter } from 'expo-router'
import { useState } from 'react'
import { Platform, ScrollView, StyleSheet, TextInput, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { useAccount } from '@/features/account/data-access/account-store'
import { deleteAccount } from '@/features/account/data-access/delete-account'
import { useKeyboardOverlap } from '@/features/chats/data-access/use-keyboard-overlap'
import { requireUnlock } from '@/features/lock/data-access/lock-gate'
import { useWipePhone } from '@/features/lock/data-access/use-pin-try'
import { LockUiHoldButton } from '@/features/lock/ui/lock-ui-hold-button'
import { LOCK_COPY } from '@/features/lock/lock-copy'
import { SAFETY_COPY } from '@/features/safety/safety-copy'
import { formatError } from '@/features/wallet/util/format-error'
import { useCopy } from '@/i18n/language'
import { Button, IconButton } from '@/ui/button'
import { Icon } from '@/ui/icon'
import { radius, space, usePalette } from '@/ui/look'
import { InfoButton } from '@/ui/sheet'
import { Card, Screen } from '@/ui/surface'
import { Txt, textStyle } from '@/ui/text'

// Account deletion in the app (a store requirement). The
// person types their @name to confirm; Lunko Edge deletes the account first, then the phone wipes
// what it keeps and the app goes back to the welcome screen. The wallet and its funds are the
// person's own and stay untouched (non-custodial).

export function SafetyFeatureDeleteAccount() {
  const copy = useCopy(SAFETY_COPY)
  const lockCopy = useCopy(LOCK_COPY)
  const wipePhone = useWipePhone()
  const router = useRouter()
  const palette = usePalette()
  const account = useAccount()
  const wallet = useMobileWallet()
  const queryClient = useQueryClient()
  const insets = useSafeAreaInsets()
  // Android 15+ draws edge to edge and no longer resizes for the keyboard: the button rides above it.
  const { onLayout: onKeyboardLayout, overlap: keyboardOverlap, ref: keyboardRef } = useKeyboardOverlap()
  const handle = account.status === 'ready' ? account.profile.handle : null
  const [typed, setTyped] = useState('')
  const [working, setWorking] = useState(false)
  const [failed, setFailed] = useState(false)
  const confirmed = handle !== null && typed.trim().replace(/^@/, '').toLowerCase() === handle

  const remove = async () => {
    if (!handle || !confirmed) return
    // With the app lock on, deleting the account asks for the PIN or the fingerprint first.
    if (!(await requireUnlock('settings'))) return
    setWorking(true)
    setFailed(false)
    try {
      const { wiped } = await deleteAccount(handle, {
        forgetLoaded: () => queryClient.clear(),
        forgetWallet: () => wallet.disconnect(),
      })
      if (!wiped) console.warn('[account] deleted on the server; some data on this phone was not wiped')
      // The account is gone: the app shows the welcome screen by itself (src/app/_layout.tsx).
    } catch (error) {
      console.warn('[account] not deleted:', formatError(error))
      setFailed(true)
      setWorking(false)
    }
  }

  return (
    <Screen
      contentStyle={styles.screen}
      scroll={false}
      header={
        <View style={styles.header}>
          <IconButton accessibilityLabel={copy.back} icon="caret-left" onPress={() => router.back()} />
          <Txt accessibilityRole="header" style={styles.title} variant="title2">
            {copy.deleteAccount}
          </Txt>
        </View>
      }
    >
      <View
        onLayout={onKeyboardLayout}
        ref={keyboardRef}
        style={[styles.fill, { paddingBottom: Math.max(insets.bottom, keyboardOverlap) }]}
      >
        <ScrollView
          contentContainerStyle={styles.scroll}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
          style={styles.fill}
        >
          <Card style={styles.card}>
            <Txt variant="title3">{copy.deleteTitle}</Txt>
            {copy.deleteWhat.map((line, index) => (
              <View key={line} style={styles.line}>
                <Icon
                  color={palette.mood.danger.text}
                  name={index === 0 ? 'user-circle' : index === 1 ? 'trash' : 'wallet'}
                  size={20}
                />
                <Txt style={styles.flex} tone="secondary">
                  {line}
                </Txt>
                {index === 0 ? <InfoButton body={copy.deleteNameInfo} title={copy.deleteNameInfoTitle} /> : null}
              </View>
            ))}
            <View style={styles.line}>
              <Icon color={palette.text2} name="shield-check" size={20} />
              <Txt style={styles.flex} tone="secondary">
                {copy.deleteKept}
              </Txt>
            </View>
            <Txt variant="bodyStrong">{copy.deleteNoUndo}</Txt>
          </Card>

          {handle ? (
            <Card style={styles.card}>
              <Txt tone="secondary" variant="subhead">
                {copy.deleteType(handle)}
              </Txt>
              <View style={[styles.field, { backgroundColor: palette.sunken, borderColor: palette.border }]}>
                <Txt tone="tertiary">@</Txt>
                <TextInput
                  accessibilityLabel={copy.deleteTypeLabel}
                  autoCapitalize="none"
                  autoComplete="off"
                  autoCorrect={false}
                  editable={!working}
                  importantForAutofill="no"
                  keyboardType={Platform.OS === 'ios' ? 'ascii-capable' : 'default'}
                  maxLength={33}
                  onChangeText={setTyped}
                  placeholder={handle}
                  placeholderTextColor={palette.text3}
                  selectionColor={palette.accent}
                  style={[styles.input, textStyle('body', 500), { color: palette.text }]}
                  value={typed}
                />
              </View>
              {failed ? (
                <Txt color={palette.mood.danger.text} variant="subhead">
                  {copy.deleteFailed}
                </Txt>
              ) : null}
            </Card>
          ) : null}
          {/* Without Lunko Edge the account cannot be deleted; this phone can still be wiped, after a hold. */}
          {handle && failed ? (
            <Card style={styles.card}>
              <Txt variant="bodyStrong">{copy.deleteOffline}</Txt>
              <Txt tone="secondary">{copy.deleteOfflineLead}</Txt>
              <LockUiHoldButton
                disabled={working}
                hint={lockCopy.wipeHold}
                label={copy.deleteOffline}
                onDone={() => {
                  setWorking(true)
                  void requireUnlock('settings').then((unlocked) => {
                    if (unlocked) void wipePhone()
                    else setWorking(false)
                  })
                }}
              />
            </Card>
          ) : null}
        </ScrollView>
        {handle ? (
          <View style={styles.footer}>
            <Button disabled={!confirmed} kind="danger" loading={working} onPress={() => void remove()}>
              {working ? copy.deleting : copy.deleteForever}
            </Button>
          </View>
        ) : null}
      </View>
    </Screen>
  )
}

const styles = StyleSheet.create({
  card: { gap: space[3] },
  field: {
    alignItems: 'center',
    borderRadius: radius.md,
    borderWidth: 1,
    flexDirection: 'row',
    gap: space[1],
    paddingHorizontal: space[4],
  },
  fill: { flex: 1 },
  flex: { flex: 1 },
  footer: { paddingTop: space[3] },
  header: { alignItems: 'center', flexDirection: 'row', gap: space[1], marginLeft: -space[2], paddingTop: space[1] },
  input: { flex: 1, paddingVertical: space[3] },
  line: { alignItems: 'flex-start', flexDirection: 'row', gap: space[3] },
  screen: { paddingBottom: space[3] },
  scroll: { gap: space[4], paddingBottom: space[4] },
  title: { flex: 1 },
})
