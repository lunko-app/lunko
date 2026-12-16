import { useFocusEffect, useRouter } from 'expo-router'
import { useCallback, useEffect, useState } from 'react'
import { ActivityIndicator, AppState, StyleSheet, View } from 'react-native'

import { screenShield } from '@/adapters/screen-shield'
import { AccountFeatureRecoverySetup, type RecoverySetupMode } from '@/features/account/account-feature-recovery-setup'
import {
  hasUnfinishedMove,
  hasUnfinishedReplace,
  keyBehindFingerprint,
  protectAction,
  recoveryKeyState,
  type RecoveryKeyState,
  resumeUnfinishedReplace,
  saveAccountKeyUnderFingerprint,
} from '@/features/account/data-access/account-recovery'
import { useAccount } from '@/features/account/data-access/account-store'
import { readRecoveryCode } from '@/features/account/data-access/recovery-key'
import { fingerprintAvailable, readRecoveryRecord } from '@/features/account/data-access/recovery-store'
import { RECOVERY_COPY } from '@/features/account/recovery-copy'
import { RECOVERY_KEY_COPY } from '@/features/account/recovery-key-copy'
import { AccountUiEnterKey, AccountUiStatusLine } from '@/features/account/ui/account-ui-enter-key'
import { AccountUiRecoveryCode } from '@/features/account/ui/account-ui-recovery-code'
import { encodeRecoveryKey } from '@/features/account/util/recovery-key-code'
import { CHATS_COPY } from '@/features/chats/chats-copy'
import { useCopy, useUiLanguage } from '@/i18n/language'
import { Button, IconButton } from '@/ui/button'
import { Icon } from '@/ui/icon'
import { space, usePalette } from '@/ui/look'
import { InfoButton } from '@/ui/sheet'
import { Card, Screen } from '@/ui/surface'
import { Txt } from '@/ui/text'

// Menu › Recovery key. Where Lunko Edge knows recovery keys:
// - an account of 1.1.1–1.2.0 sees the move to a new key first (the code of its device key still shows until then);
// - an account with the key gets «Show» (behind the fingerprint, when kept there), «Check», «Replace» and
//   «Keep behind fingerprint».
// Elsewhere the screen shows the code of the device key, as in 1.2.0. Every action starts with «Protecting actions»,
// the screen is kept out of screenshots while on view, and a code on view covers itself when the app leaves.

type View_ =
  | { name: 'loading' }
  | { name: 'stopped' }
  | { name: 'main'; state: RecoveryKeyState; saved: boolean }
  | { name: 'setup'; mode: RecoverySetupMode; replaces: Uint8Array | null; resume: boolean }
  /** A typed code: to check it, to replace the key (the current one), or to keep it behind the fingerprint. */
  | { name: 'enter'; purpose: 'check' | 'replace' | 'save' }

const SHIELD_TAG = 'screen:recovery-key-menu'

export function SettingsFeatureRecoveryKey() {
  const copy = useCopy(RECOVERY_COPY)
  const keyCopy = useCopy(RECOVERY_KEY_COPY)
  const chatsCopy = useCopy(CHATS_COPY)
  const language = useUiLanguage()
  const palette = usePalette()
  const router = useRouter()
  const account = useAccount()
  const handle = account.status === 'ready' ? account.profile.handle : null
  const [view, setView] = useState<View_>({ name: 'loading' })
  const [shown, setShown] = useState<string | null>(null)
  const [reading, setReading] = useState(false)
  const [line, setLine] = useState<{ text: string; good?: boolean } | null>(null)
  const [attempt, setAttempt] = useState(0)

  useFocusEffect(
    useCallback(() => {
      screenShield.acquire(SHIELD_TAG)
      return () => {
        screenShield.release(SHIELD_TAG)
        setShown(null)
      }
    }, []),
  )
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => {
      if (state !== 'active') setShown(null)
    })
    return () => subscription.remove()
  }, [])

  useEffect(() => {
    let live = true
    ;(async () => {
      if (await hasUnfinishedMove()) return setView({ mode: 'move', name: 'setup', replaces: null, resume: true })
      if (await hasUnfinishedReplace()) {
        await resumeUnfinishedReplace()
        return setAttempt((n) => n + 1)
      }
      const [state, record] = await Promise.all([recoveryKeyState(), readRecoveryRecord()])
      setView({ name: 'main', saved: record?.saved === true, state })
    })().catch(() => live && setView({ name: 'stopped' }))
    return () => {
      live = false
    }
  }, [attempt])

  const reload = () => {
    setShown(null)
    setLine(null)
    setAttempt((n) => n + 1)
  }

  async function showOldCode() {
    // The old code opens the whole account: the fingerprint first when the phone has one, else the LUNKO PIN.
    if ((await protectAction(keyCopy.fingerprintPrompt)).status === 'cancelled') return
    setReading(true)
    try {
      setShown(await readRecoveryCode())
    } finally {
      setReading(false)
    }
  }

  async function startMove() {
    const passed = await protectAction(keyCopy.fingerprintPrompt)
    if (passed.status === 'cancelled') return
    setView({ mode: 'move', name: 'setup', replaces: null, resume: false })
  }

  async function showKey() {
    setLine(null)
    const opened = await keyBehindFingerprint(keyCopy.fingerprintPrompt)
    if (opened === 'cancelled') return
    if (opened === 'gone') {
      setLine({ text: keyCopy.fingerprintGone })
      setView((now) => (now.name === 'main' ? { ...now, saved: false } : now))
      return
    }
    setShown(encodeRecoveryKey(opened))
  }

  async function startReplace() {
    setLine(null)
    const passed = await protectAction(keyCopy.fingerprintPrompt)
    if (passed.status === 'cancelled') return
    if (passed.status === 'key') setView({ mode: 'replace', name: 'setup', replaces: passed.key, resume: false })
    else setView({ name: 'enter', purpose: 'replace' })
  }

  const header = (
    <View style={styles.header}>
      <IconButton accessibilityLabel={chatsCopy.back} icon="caret-left" onPress={() => router.back()} />
      <Txt accessibilityRole="header" numberOfLines={1} style={styles.title} variant="title2">
        {copy.title}
      </Txt>
      <InfoButton
        body={view.name === 'main' && view.state !== 'unsupported' ? keyCopy.keyInfo : copy.info}
        title={copy.title}
      />
    </View>
  )

  if (view.name === 'setup' && handle) {
    return (
      <Screen header={header} scroll={false}>
        <AccountFeatureRecoverySetup
          handle={handle}
          language={language}
          mode={view.mode}
          onDone={reload}
          replaces={view.replaces}
          resume={view.resume}
        />
      </Screen>
    )
  }

  if (view.name === 'enter') {
    return (
      <Screen header={header}>
        <AccountUiEnterKey
          onCancel={reload}
          onKey={(key) => {
            if (view.purpose === 'replace') setView({ mode: 'replace', name: 'setup', replaces: key, resume: false })
            else
              void saveAccountKeyUnderFingerprint(key, keyCopy.fingerprintPrompt).then((result) => {
                reload()
                if (result === 'ok') setLine({ good: true, text: keyCopy.fingerprintSaved })
              })
          }}
          purpose={view.purpose}
        />
      </Screen>
    )
  }

  if (view.name === 'loading' || view.name === 'stopped' || view.name === 'setup' || !handle) {
    return (
      <Screen header={header}>
        <Card style={styles.covered}>
          {view.name === 'stopped' ? (
            <>
              <AccountUiStatusLine color={palette.semantic.warning.fg} icon="warning-circle">
                {keyCopy.offline}
              </AccountUiStatusLine>
              <Button kind="secondary" onPress={reload} size="small">
                {keyCopy.retry}
              </Button>
            </>
          ) : (
            <ActivityIndicator color={palette.text3} />
          )}
        </Card>
      </Screen>
    )
  }

  const codeCard = shown ? (
    <>
      <AccountUiRecoveryCode code={shown} handle={handle} />
      <Button icon="eye-slash" kind="secondary" onPress={() => setShown(null)}>
        {copy.hide}
      </Button>
    </>
  ) : null

  if (view.state === 'unsupported' || view.state === 'none') {
    return (
      <Screen header={header}>
        {view.state === 'none' ? (
          <Card style={styles.move}>
            <Icon color={palette.accentText} name="key" size={28} />
            <View style={styles.titleRow}>
              <Txt style={styles.title} variant="title3">
                {keyCopy.moveTitle}
              </Txt>
              <InfoButton body={keyCopy.moveInfo} title={keyCopy.moveTitle} />
            </View>
            <Txt tone="secondary" variant="subhead">
              {keyCopy.moveLead}
            </Txt>
            <Button onPress={() => void startMove()}>{keyCopy.moveStart}</Button>
          </Card>
        ) : (
          <Txt tone="secondary" variant="subhead">
            {copy.keyLead(handle)}
          </Txt>
        )}
        {codeCard ?? (
          <Button
            disabled={reading}
            icon="eye"
            kind={view.state === 'none' ? 'secondary' : 'primary'}
            loading={reading}
            onPress={() => void showOldCode()}
          >
            {copy.show}
          </Button>
        )}
      </Screen>
    )
  }

  return (
    <Screen header={header}>
      <Txt tone="secondary" variant="subhead">
        {keyCopy.setLead}
      </Txt>
      <Card style={styles.status}>
        <Icon color={palette.text2} name={view.saved ? 'fingerprint' : 'key'} size={22} />
        <Txt style={styles.title} variant="subhead">
          {view.saved ? keyCopy.fingerprintSaved : keyCopy.onlyWritten}
        </Txt>
      </Card>
      {line ? (
        <AccountUiStatusLine
          color={line.good ? palette.semantic.success.fg : palette.semantic.warning.fg}
          icon={line.good ? 'check-circle' : 'warning-circle'}
        >
          {line.text}
        </AccountUiStatusLine>
      ) : null}
      {codeCard ??
        (view.saved ? (
          <Button icon="eye" onPress={() => void showKey()}>
            {copy.show}
          </Button>
        ) : null)}
      <Button icon="seal-check" kind="secondary" onPress={() => setView({ name: 'enter', purpose: 'check' })}>
        {keyCopy.check}
      </Button>
      <Button icon="arrow-clockwise" kind="secondary" onPress={() => void startReplace()}>
        {keyCopy.replace}
      </Button>
      {!view.saved && fingerprintAvailable() ? (
        <Button icon="fingerprint" kind="secondary" onPress={() => setView({ name: 'enter', purpose: 'save' })}>
          {keyCopy.saveUnderFingerprint}
        </Button>
      ) : null}
    </Screen>
  )
}

const styles = StyleSheet.create({
  covered: { alignItems: 'center', gap: space[3], justifyContent: 'center', minHeight: 160 },
  header: { alignItems: 'center', flexDirection: 'row', gap: space[1], marginLeft: -space[2], paddingTop: space[1] },
  move: { gap: space[3] },
  status: { alignItems: 'center', flexDirection: 'row', gap: space[3] },
  title: { flex: 1 },
  titleRow: { alignItems: 'center', flexDirection: 'row', gap: space[2] },
})
