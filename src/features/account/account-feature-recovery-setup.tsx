import { useEffect, useMemo, useState } from 'react'
import { ActivityIndicator, ScrollView, StyleSheet, TextInput, View } from 'react-native'

import { useShieldedScreen } from '@/adapters/screen-shield'
import {
  moveToRecoveryKey,
  recoveryKeyInProgress,
  replaceRecoveryKey,
  saveOpenKeyUnderFingerprint,
  setUpNewAccountKey,
} from '@/features/account/data-access/account-recovery'
import { EdgeBusyError, EdgeUnreachableError } from '@/features/account/data-access/edge-account'
import { fingerprintAvailable } from '@/features/account/data-access/recovery-store'
import { RECOVERY_KEY_COPY } from '@/features/account/recovery-key-copy'
import { AccountUiRecoveryCode } from '@/features/account/ui/account-ui-recovery-code'
import { encodeRecoveryKey, groupMatches, pickCheckGroups } from '@/features/account/util/recovery-key-code'
import { copyIn, toUiLanguage } from '@/i18n/language'
import { Button, LinkText } from '@/ui/button'
import { Toggle } from '@/ui/controls'
import { Icon, type IconName } from '@/ui/icon'
import { KIT_COPY } from '@/ui/kit-copy'
import { radius, space, usePalette } from '@/ui/look'
import { InfoButton } from '@/ui/sheet'
import { Card } from '@/ui/surface'
import { textStyle, Txt } from '@/ui/text'

// The recovery key of 1.3.0 being set up: the code on a screen kept out of screenshots, the check of two groups
// picked at random, the fingerprint if the person wants it, then the steps (account-recovery.ts). Sign-up sets up a
// new account's key; Menu moves an account of 1.1.1–1.2.0 to it or replaces it. «Done» shows only after the
// messaging network and Lunko Edge both took the key.

export type RecoverySetupMode = 'new' | 'move' | 'replace'

type Phase =
  | { name: 'loading' }
  | { name: 'show' }
  | { name: 'check' }
  | { name: 'working' }
  | { name: 'stopped'; why: 'offline' | 'later' | 'failed' }
  | { name: 'moved' }

function stopOf(error: unknown): 'offline' | 'later' | 'failed' {
  if (error instanceof EdgeUnreachableError) return 'offline'
  return error instanceof EdgeBusyError ? 'later' : 'failed'
}

export function AccountFeatureRecoverySetup({
  handle,
  language,
  mode,
  onDone,
  replaces = null,
  resume = false,
}: {
  handle: string
  language: string
  mode: RecoverySetupMode
  onDone(): void
  /** For a replace: the key it replaces. */
  replaces?: Uint8Array | null
  /** A move stopped by a break: it goes on from where it stopped, without showing the key again. */
  resume?: boolean
}) {
  useShieldedScreen('recovery-key-setup')
  const ui = toUiLanguage(language)
  const copy = copyIn(RECOVERY_KEY_COPY, ui)
  const ok = copyIn(KIT_COPY, ui).ok
  const palette = usePalette()
  const field = { backgroundColor: palette.sunken, borderColor: palette.border, color: palette.text }
  const [phase, setPhase] = useState<Phase>({ name: 'loading' })
  const [key, setKey] = useState<Uint8Array | null>(null)
  const [groups, setGroups] = useState<[number, number]>(() => pickCheckGroups())
  const [typed, setTyped] = useState<[string, string]>(['', ''])
  const [wrong, setWrong] = useState<number | null>(null)
  const canSave = useMemo(() => fingerprintAvailable(), [])
  const [save, setSave] = useState(canSave)
  const [line, setLine] = useState<string | null>(null)

  useEffect(() => {
    let live = true
    recoveryKeyInProgress()
      .then((value) => {
        if (!live) return
        setKey(value)
        if (resume) void run()
        else setPhase({ name: 'show' })
      })
      .catch(() => live && setPhase({ name: 'stopped', why: 'failed' }))
    return () => {
      live = false
    }
    // Once, when the screen opens: `run` reads the key from the store itself.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  async function run() {
    setPhase({ name: 'working' })
    try {
      if (mode === 'new') await setUpNewAccountKey(handle)
      else if (mode === 'move') await moveToRecoveryKey(handle)
      else if (replaces) await replaceRecoveryKey(replaces)
      else throw new Error('a replace needs the key it replaces')
      if (mode === 'new') onDone()
      else setPhase({ name: 'moved' })
    } catch (error) {
      if (__DEV__) console.warn('[recovery] the key is not set up yet:', error)
      setPhase({ name: 'stopped', why: stopOf(error) })
    }
  }

  function toCheck() {
    setGroups(pickCheckGroups())
    setTyped(['', ''])
    setWrong(null)
    setLine(null)
    setPhase({ name: 'check' })
  }

  async function onChecked() {
    if (!key) return
    const miss = groups.find((group, index) => !groupMatches(key, group, typed[index] ?? ''))
    if (miss !== undefined) {
      setWrong(miss)
      return
    }
    setWrong(null)
    if (save) {
      const saved = await saveOpenKeyUnderFingerprint(copy.fingerprintPrompt)
      if (saved === 'cancelled') {
        setLine(copy.cancelled)
        return
      }
    }
    await run()
  }

  function setGroup(index: 0 | 1) {
    return (text: string) => {
      const next: [string, string] = [...typed]
      next[index] = text
        .toUpperCase()
        .replace(/[^0-9A-Z]/g, '')
        .slice(0, 4)
      setTyped(next)
      setWrong(null)
      setLine(null)
    }
  }

  if (phase.name === 'loading' || phase.name === 'working') {
    return (
      <View style={[styles.fill, styles.center]}>
        <ActivityIndicator color={palette.text3} />
        {phase.name === 'working' ? (
          <Txt accessibilityLiveRegion="polite" tone="secondary" variant="subhead">
            {copy.working}
          </Txt>
        ) : null}
      </View>
    )
  }

  if (phase.name === 'moved') {
    return (
      <View style={styles.fill}>
        <View style={[styles.fill, styles.center, styles.intro]}>
          <Icon color={palette.semantic.success.fg} name="check-circle" size={44} />
          <Txt accessibilityRole="header" align="center" variant="title2">
            {copy.movedTitle}
          </Txt>
          <Txt align="center" tone="secondary" variant="subhead">
            {copy.movedLead}
          </Txt>
        </View>
        <View style={styles.footer}>
          <Button onPress={onDone}>{copy.continue}</Button>
        </View>
      </View>
    )
  }

  if (phase.name === 'stopped') {
    return (
      <View style={styles.fill}>
        <View style={[styles.fill, styles.center]}>
          <StatusLine color={palette.semantic.warning.fg} icon={phase.why === 'later' ? 'clock' : 'warning-circle'}>
            {copy[phase.why]}
          </StatusLine>
        </View>
        <View style={styles.footer}>
          <Button disabled={!key} onPress={() => void run()}>
            {copy.retry}
          </Button>
        </View>
      </View>
    )
  }

  const code = key ? encodeRecoveryKey(key) : ''

  if (phase.name === 'show') {
    return (
      <View style={styles.fill}>
        <ScrollView contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false} style={styles.fill}>
          <View style={styles.intro}>
            <View style={styles.titleRow}>
              <Txt accessibilityRole="header" style={styles.fill} variant="title1">
                {copy.keyTitle}
              </Txt>
              <InfoButton body={copy.keyInfo} closeLabel={ok} title={copy.keyTitle} />
            </View>
            <Txt tone="secondary" variant="subhead">
              {copy.keyLead(handle)}
            </Txt>
          </View>
          <AccountUiRecoveryCode code={code} handle={handle} />
        </ScrollView>
        <View style={styles.footer}>
          <Button onPress={toCheck}>{copy.written}</Button>
        </View>
      </View>
    )
  }

  const filled = typed.every((group) => group.length === 4)
  return (
    <View style={styles.fill}>
      <ScrollView
        contentContainerStyle={styles.scroll}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
        style={styles.fill}
      >
        <View style={styles.intro}>
          <Txt accessibilityRole="header" variant="title1">
            {copy.checkTitle}
          </Txt>
          <Txt tone="secondary" variant="subhead">
            {copy.checkLead(groups[0] + 1, groups[1] + 1)}
          </Txt>
        </View>
        <Card style={styles.card}>
          {groups.map((group, index) => (
            <View key={group} style={styles.groupRow}>
              <Txt style={styles.fill} variant="bodyStrong">
                {copy.groupLabel(group + 1)}
              </Txt>
              <TextInput
                accessibilityLabel={copy.groupLabel(group + 1)}
                autoCapitalize="characters"
                autoComplete="off"
                autoCorrect={false}
                autoFocus={index === 0}
                importantForAutofill="no"
                maxLength={4}
                onChangeText={setGroup(index as 0 | 1)}
                placeholder="XXXX"
                placeholderTextColor={palette.text3}
                selectionColor={palette.accent}
                spellCheck={false}
                style={[styles.group, textStyle('title3', 600), field]}
                value={typed[index]}
              />
            </View>
          ))}
          {wrong !== null ? (
            <StatusLine color={palette.semantic.warning.fg} icon="warning-circle">
              {copy.groupWrong(wrong + 1)}
            </StatusLine>
          ) : null}
          <LinkText onPress={() => setPhase({ name: 'show' })}>{copy.showAgain}</LinkText>
        </Card>
        {canSave ? (
          <View style={[styles.saveRow, { backgroundColor: palette.sunken, borderColor: palette.border }]}>
            <Txt style={styles.fill} variant="bodyStrong">
              {copy.fingerprint}
            </Txt>
            <InfoButton body={copy.fingerprintInfo} closeLabel={ok} title={copy.fingerprint} />
            <Toggle accessibilityLabel={copy.fingerprint} onChange={setSave} value={save} />
          </View>
        ) : null}
      </ScrollView>
      <View style={styles.footer}>
        {line ? (
          <StatusLine color={palette.semantic.warning.fg} icon="warning-circle">
            {line}
          </StatusLine>
        ) : null}
        <Button disabled={!filled} onPress={() => void onChecked()}>
          {copy.done}
        </Button>
      </View>
    </View>
  )
}

/** A status with its meaning in words; the colour and the icon only repeat it. */
function StatusLine({ children, color, icon }: { children: string; color: string; icon: IconName }) {
  return (
    <View accessibilityLiveRegion="polite" style={styles.line}>
      <Icon color={color} name={icon} size={18} />
      <Txt color={color} style={styles.fill} variant="subhead">
        {children}
      </Txt>
    </View>
  )
}

const styles = StyleSheet.create({
  card: { gap: space[3] },
  center: { alignItems: 'center', gap: space[3], justifyContent: 'center' },
  fill: { flex: 1 },
  footer: { gap: space[2], paddingTop: space[3] },
  group: {
    borderRadius: radius.md,
    borderWidth: 1,
    letterSpacing: 3,
    minWidth: 112,
    paddingHorizontal: space[3],
    paddingVertical: space[2],
    textAlign: 'center',
  },
  groupRow: { alignItems: 'center', flexDirection: 'row', gap: space[3] },
  intro: { gap: space[2] },
  line: { alignItems: 'center', flexDirection: 'row', gap: space[2] },
  saveRow: {
    alignItems: 'center',
    borderRadius: radius.md,
    borderWidth: 1,
    flexDirection: 'row',
    gap: space[2],
    paddingHorizontal: space[4],
    paddingVertical: space[3],
  },
  scroll: { gap: space[6], paddingBottom: space[4], paddingTop: space[6] },
  titleRow: { alignItems: 'center', flexDirection: 'row', gap: space[2] },
})
