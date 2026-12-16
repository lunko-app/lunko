import { useEffect, useState } from 'react'
import { ActivityIndicator, ScrollView, StyleSheet, TextInput, View } from 'react-native'

import { useShieldedScreen } from '@/adapters/screen-shield'
import { AccountFeatureRecoverySetup } from '@/features/account/account-feature-recovery-setup'
import {
  hasUnfinishedMove,
  type KeyRestoreResult,
  openKeyExists,
  recoveryKeyState,
  type RecoveryKeyState,
  restoreWithRecoveryKey,
  revokeAllOtherDevices,
  saveAccountKeyUnderFingerprint,
} from '@/features/account/data-access/account-recovery'
import { peekDeviceKey } from '@/features/account/data-access/device-key'
import { saveAccount } from '@/features/account/data-access/account-store'
import { readRecoveryCode, restoreAccount, type RestoreResult } from '@/features/account/data-access/recovery-key'
import { fingerprintAvailable } from '@/features/account/data-access/recovery-store'
import { RECOVERY_COPY, type RecoveryCopy } from '@/features/account/recovery-copy'
import { RECOVERY_KEY_COPY, type RecoveryKeyCopy } from '@/features/account/recovery-key-copy'
import { readTypedRecoveryCode } from '@/features/account/util/recovery-key-code'
import { AccountUiRecoveryCode } from '@/features/account/ui/account-ui-recovery-code'
import { handleProblem, normalizeHandle } from '@/features/account/util/handle'
import { ChatsUiFindableRow } from '@/features/chats/ui/chats-ui-findable-row'
import type { OnboardingCopy } from '@/features/onboarding/onboarding-copy'
import { copyIn, toUiLanguage } from '@/i18n/language'
import { KIT_COPY } from '@/ui/kit-copy'
import { Button, IconButton } from '@/ui/button'
import { Toggle } from '@/ui/controls'
import { Icon, type IconName } from '@/ui/icon'
import { radius, space, usePalette } from '@/ui/look'
import { InfoButton } from '@/ui/sheet'
import { Card } from '@/ui/surface'
import { textStyle, Txt } from '@/ui/text'
import { LinkStep, linkCopy } from '@/features/onboarding/onboarding-link'

// The two recovery screens of sign-in. After the @name is claimed, the recovery key is shown once
// with the @name it brings back, and the person says they saved it before the account opens. «I
// already have an account» brings an account back with its @name and recovery key. Both screens
// keep their content out of screenshots, recordings and the app switcher.

export function recoveryCopy(language: string): RecoveryCopy {
  return copyIn(RECOVERY_COPY, toUiLanguage(language))
}

function okIn(language: string): string {
  return copyIn(KIT_COPY, toUiLanguage(language)).ok
}

/** The account to open once the person has saved its recovery key. */
export interface NewAccount {
  handle: string
  displayName: string
}

export function recoveryKeyCopy(language: string): RecoveryKeyCopy {
  return copyIn(RECOVERY_KEY_COPY, toUiLanguage(language))
}

/**
 * The step after the @name: the recovery key of 1.3.0 where Lunko Edge knows recovery keys, the code of this phone's
 * device key where it does not yet (as in 1.2.0). A sign-up stopped by a break goes on with the key kept open.
 */
export function RecoveryKeyStep({ account, language }: { account: NewAccount; language: string }) {
  const palette = usePalette()
  const copy = recoveryKeyCopy(language)
  const [state, setState] = useState<{ key: RecoveryKeyState; resume: boolean } | 'loading' | 'stopped'>('loading')
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    let live = true
    Promise.all([recoveryKeyState(), openKeyExists()])
      .then(([key, open]) => live && setState({ key, resume: key === 'set' && open }))
      .catch(() => live && setState('stopped'))
    return () => {
      live = false
    }
  }, [attempt])

  const open = () => saveAccount({ displayName: account.displayName, handle: account.handle, language })

  useEffect(() => {
    // The key was set up before a break, and only the account did not open: it opens now.
    if (typeof state === 'object' && state.key === 'set' && !state.resume) void open().catch(() => setState('stopped'))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state])

  if (state === 'stopped') {
    return (
      <View style={[styles.fill, styles.center]}>
        <StatusLine color={palette.semantic.warning.fg} icon="warning-circle">
          {copy.offline}
        </StatusLine>
        <Button
          kind="secondary"
          onPress={() => {
            setState('loading')
            setAttempt((n) => n + 1)
          }}
          size="small"
        >
          {copy.retry}
        </Button>
      </View>
    )
  }
  if (state === 'loading' || (state.key === 'set' && !state.resume)) {
    return (
      <View style={[styles.fill, styles.center]}>
        <ActivityIndicator color={palette.text3} />
      </View>
    )
  }
  if (state.key === 'unsupported') return <DeviceKeyStep account={account} language={language} />
  return (
    <AccountFeatureRecoverySetup
      handle={account.handle}
      language={language}
      mode="new"
      onDone={() => void open().catch(() => setState('stopped'))}
      resume={state.resume}
    />
  )
}

/** The code of this phone's device key, as in 1.1.1–1.2.0: for a Lunko Edge without recovery keys. */
export function DeviceKeyStep({ account, language }: { account: NewAccount; language: string }) {
  useShieldedScreen('recovery-key')
  const copy = recoveryCopy(language)
  const palette = usePalette()
  const [code, setCode] = useState<string | null | 'failed'>(null)
  const [saved, setSaved] = useState(false)
  const [opening, setOpening] = useState<'idle' | 'working' | 'failed'>('idle')
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    let live = true
    readRecoveryCode()
      .then((value) => live && setCode(value ?? 'failed'))
      .catch(() => live && setCode('failed'))
    return () => {
      live = false
    }
  }, [attempt])

  async function onContinue() {
    if (!saved || opening === 'working') return
    setOpening('working')
    try {
      await saveAccount({ displayName: account.displayName, handle: account.handle, language })
    } catch {
      setOpening('failed')
    }
  }

  return (
    <View style={styles.fill}>
      <ScrollView contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false} style={styles.fill}>
        <View style={styles.intro}>
          <View style={styles.titleRow}>
            <Txt accessibilityRole="header" style={styles.fill} variant="title1">
              {copy.keyTitle}
            </Txt>
            <InfoButton body={copy.info} closeLabel={okIn(language)} title={copy.title} />
          </View>
          <Txt tone="secondary" variant="subhead">
            {copy.keyLead(account.handle)}
          </Txt>
        </View>

        {code === null ? (
          <ActivityIndicator color={palette.text3} />
        ) : code === 'failed' ? (
          <View style={styles.status}>
            <StatusLine color={palette.semantic.warning.fg} icon="warning-circle">
              {copy.readFailed}
            </StatusLine>
            <Button kind="secondary" onPress={() => setAttempt((n) => n + 1)} size="small">
              {copy.show}
            </Button>
          </View>
        ) : (
          <AccountUiRecoveryCode code={code} handle={account.handle} />
        )}

        <Txt tone="tertiary" variant="footnote">
          {copy.inMenu}
        </Txt>
      </ScrollView>

      <View style={styles.footer}>
        {opening === 'failed' ? (
          <StatusLine color={palette.semantic.warning.fg} icon="warning-circle">
            {copy.failed}
          </StatusLine>
        ) : null}
        <View style={[styles.savedRow, { backgroundColor: palette.sunken, borderColor: palette.border }]}>
          <Txt style={styles.fill} variant="bodyStrong">
            {copy.saved}
          </Txt>
          <Toggle
            accessibilityLabel={copy.saved}
            disabled={typeof code !== 'string' || code === 'failed'}
            onChange={setSaved}
            value={saved}
          />
        </View>
        <Button disabled={!saved || opening === 'working'} onPress={() => void onContinue()}>
          {copy.continue}
        </Button>
      </View>
    </View>
  )
}

export type RestoreSubmit =
  | { status: 'idle' }
  | { status: 'working' }
  | Exclude<RestoreResult, { status: 'restored' }>
  | { status: 'offline' }
  | { status: 'later' }
  | { status: 'failed' }
  /** The code of 1.1.1–1.2.0 needs the @name too. */
  | { status: 'handle_for_old' }
  /** Answers to the recovery key of 1.3.0. */
  | { status: 'key_no_account' }
  | Extract<KeyRestoreResult, { status: 'handle_needed' } | { status: 'not_held' }>

/** The line above the button after a restore did not go through, in plain words. */
export function restoreLine(
  copy: RecoveryCopy,
  submit: RestoreSubmit,
  handle: string,
  keyCopy: RecoveryKeyCopy = RECOVERY_KEY_COPY.en,
): string | null {
  switch (submit.status) {
    case 'bad_code':
      return copy.badCode
    case 'no_account':
      return copy.noAccount(handle)
    case 'wrong_key':
      return copy.wrongKey(handle)
    case 'moved':
      return keyCopy.movedCode
    case 'handle_for_old':
      return keyCopy.handleForOld
    case 'handle_needed':
      return keyCopy.handleNeeded
    case 'not_held':
      return keyCopy.notHeld
    case 'key_no_account':
      return keyCopy.noAccount
    case 'phone_has_name':
      return copy.phoneHasName(submit.handle)
    case 'offline':
      return copy.offline
    case 'later':
      return copy.later
    case 'failed':
      return copy.failed
    default:
      return null
  }
}

type RestorePhase =
  | { name: 'form' }
  /** The key of 1.3.0 brought the account back: what stays behind, and the other devices. */
  | { name: 'restored'; handle: string; key: Uint8Array; others: number }
  /** The code of 1.1.1–1.2.0 brought it back into a new inbox: the offer of the new key. */
  | { name: 'offer'; handle: string }
  /** `resume`: a move a break stopped during sign-in goes on where it stopped. */
  | { name: 'move'; handle: string; resume?: boolean }
  /** Joining by QR from the person's phone (onboarding-link.tsx). */
  | { name: 'link' }

export function RestoreStep({
  copy: onboarding,
  language,
  onBack,
  stopOf,
}: {
  copy: OnboardingCopy
  language: string
  onBack(): void
  stopOf(error: unknown): 'offline' | 'later' | 'failed'
}) {
  useShieldedScreen('recovery-restore')
  const copy = recoveryCopy(language)
  const keyCopy = recoveryKeyCopy(language)
  const palette = usePalette()
  const field = { backgroundColor: palette.sunken, borderColor: palette.border }
  const [phase, setPhase] = useState<RestorePhase>({ name: 'form' })
  useEffect(() => {
    let live = true
    ;(async () => {
      // A move to the new key a break stopped here (Edge may hold it already, the old key revoked): it goes on.
      if (!(await hasUnfinishedMove())) return
      const name = (await peekDeviceKey())?.handle
      if (live && name) setPhase({ handle: name, name: 'move', resume: true })
    })().catch(() => undefined)
    return () => {
      live = false
    }
  }, [])
  const [input, setInput] = useState('')
  const [code, setCode] = useState('')
  const [askHandle, setAskHandle] = useState(false)
  const [submit, setSubmit] = useState<RestoreSubmit>({ status: 'idle' })
  const [askedFor, setAskedFor] = useState('')
  const handle = normalizeHandle(input)
  const problem = input.length === 0 ? null : handleProblem(handle)
  const working = submit.status === 'working'
  const handleReady = !askHandle || (input.length > 0 && !problem)
  const canRestore = !working && code.trim().length > 0 && handleReady

  function edit(set: (text: string) => void) {
    return (text: string) => {
      set(text)
      if (submit.status !== 'idle' && !working) setSubmit({ status: 'idle' })
    }
  }

  const open = (name: string) => saveAccount({ displayName: '', handle: name, language })

  async function onRestore() {
    if (!canRestore) return
    setSubmit({ status: 'working' })
    setAskedFor(handle)
    try {
      const typed = await readTypedRecoveryCode(code)
      if (typed.kind === 'bad') {
        setSubmit({ status: 'bad_code' })
        return
      }
      if (typed.kind === 'seed') {
        // The code of 1.1.1–1.2.0 is the key of the old phone: it needs the @name, as then.
        if (!askHandle) {
          setAskHandle(true)
          setSubmit({ status: 'handle_for_old' })
          return
        }
        const result = await restoreAccount(handle, code)
        if (result.status !== 'restored') {
          setSubmit(result)
          return
        }
        // A new inbox, as in 1.1.1; where Edge knows recovery keys, the new key is offered at once.
        const state = await recoveryKeyState().catch(() => 'unsupported' as const)
        if (state === 'none') {
          setSubmit({ status: 'idle' })
          setPhase({ handle: result.handle, name: 'offer' })
          return
        }
        await open(result.handle)
        return
      }
      const result = await restoreWithRecoveryKey(typed.key, askHandle ? handle : null)
      switch (result.status) {
        case 'restored':
          setSubmit({ status: 'idle' })
          setPhase({ handle: result.handle, key: typed.key, name: 'restored', others: result.others.length })
          return
        case 'handle_needed':
          setAskHandle(true)
          setSubmit(result)
          return
        case 'no_account':
          setSubmit({ status: 'key_no_account' })
          return
        case 'not_held':
          setSubmit(result)
          return
        case 'phone_has_name':
          setSubmit(result.handle ? { handle: result.handle, status: 'phone_has_name' } : { status: 'failed' })
          return
        case 'unsupported':
          setSubmit({ status: 'later' })
          return
      }
    } catch (error) {
      setSubmit({ status: stopOf(error) })
    }
  }

  if (phase.name === 'restored') {
    return (
      <RestoredStep
        handle={phase.handle}
        keyBytes={phase.key}
        language={language}
        onOpen={open}
        others={phase.others}
        stopOf={stopOf}
      />
    )
  }
  if (phase.name === 'link') {
    return (
      <LinkStep
        backLabel={onboarding.back}
        language={language}
        onBack={() => setPhase({ name: 'form' })}
        onLinked={async (name) => void (await open(name))}
        stopOf={stopOf}
      />
    )
  }
  if (phase.name === 'move') {
    return (
      <AccountFeatureRecoverySetup
        handle={phase.handle}
        language={language}
        mode="move"
        onDone={() => void open(phase.handle)}
        resume={phase.resume === true}
      />
    )
  }
  if (phase.name === 'offer') {
    return (
      <View style={styles.fill}>
        <View style={[styles.fill, styles.center]}>
          <Icon color={palette.accent} name="key" size={40} />
          <View style={styles.titleRow}>
            <Txt accessibilityRole="header" align="center" style={styles.fill} variant="title2">
              {keyCopy.moveTitle}
            </Txt>
            <InfoButton body={keyCopy.moveInfo} closeLabel={okIn(language)} title={keyCopy.moveTitle} />
          </View>
          <Txt align="center" tone="secondary" variant="subhead">
            {keyCopy.moveLead}
          </Txt>
        </View>
        <View style={styles.footer}>
          <Button onPress={() => setPhase({ handle: phase.handle, name: 'move' })}>{keyCopy.moveStart}</Button>
          <Button kind="secondary" onPress={() => void open(phase.handle)}>
            {keyCopy.notNow}
          </Button>
        </View>
      </View>
    )
  }

  const line = restoreLine(copy, submit, askedFor, keyCopy)

  return (
    <View style={styles.fill}>
      <ScrollView
        contentContainerStyle={[styles.scroll, styles.underBack]}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
        style={styles.fill}
      >
        <View style={styles.back}>
          <IconButton accessibilityLabel={onboarding.back} icon="caret-left" onPress={working ? noop : onBack} />
        </View>

        <View style={styles.intro}>
          <View style={styles.titleRow}>
            <Txt accessibilityRole="header" style={styles.fill} variant="title1">
              {copy.restoreTitle}
            </Txt>
            <InfoButton body={copy.restoreInfo} closeLabel={okIn(language)} title={copy.restoreTitle} />
          </View>
          <Txt tone="secondary" variant="subhead">
            {keyCopy.restoreLead}
          </Txt>
        </View>

        <Card style={styles.card}>
          <Txt variant="bodyStrong">{keyCopy.codeLabel}</Txt>
          <TextInput
            accessibilityHint={keyCopy.codeHint}
            accessibilityLabel={keyCopy.codeLabel}
            autoCapitalize="characters"
            autoComplete="password"
            autoCorrect={false}
            autoFocus
            editable={!working}
            importantForAutofill="yes"
            maxLength={120}
            multiline
            onChangeText={edit(setCode)}
            placeholder="XXXX XXXX XXXX XXXX"
            placeholderTextColor={palette.text3}
            selectionColor={palette.accent}
            spellCheck={false}
            style={[styles.field, styles.codeField, textStyle('body', 600), field, { color: palette.text }]}
            textContentType="password"
            value={code}
          />
          <Txt tone="tertiary" variant="footnote">
            {keyCopy.codeHint}
          </Txt>
        </Card>

        {askHandle ? (
          <Card style={styles.card}>
            <View style={[styles.field, styles.handleField, field]}>
              <Txt tone="tertiary">@</Txt>
              <TextInput
                accessibilityLabel={onboarding.handleLabel}
                autoCapitalize="none"
                autoComplete="username"
                autoCorrect={false}
                autoFocus
                editable={!working}
                keyboardType="default"
                maxLength={32}
                onChangeText={edit(setInput)}
                placeholder={onboarding.handlePlaceholder}
                placeholderTextColor={palette.text3}
                returnKeyType="done"
                selectionColor={palette.accent}
                spellCheck={false}
                style={[styles.input, textStyle('body', 500), { color: palette.text }]}
                textContentType="username"
                value={input}
              />
            </View>
            {problem ? (
              <StatusLine color={palette.semantic.warning.fg} icon="warning-circle">
                {onboarding.problems[problem]}
              </StatusLine>
            ) : null}
          </Card>
        ) : null}
      </ScrollView>

      <View style={styles.footer}>
        {line ? (
          <StatusLine color={palette.semantic.warning.fg} icon={submit.status === 'later' ? 'clock' : 'warning-circle'}>
            {line}
          </StatusLine>
        ) : null}
        <Button disabled={!canRestore} onPress={() => void onRestore()}>
          {working ? copy.restoring : copy.restore}
        </Button>
        {/* No code at hand, but the phone with the account is: join it by QR. */}
        <Button disabled={working} icon="qr-code" kind="ghost" onPress={() => setPhase({ name: 'link' })}>
          {linkCopy(language).linkEntry}
        </Button>
      </View>
    </View>
  )
}

/**
 * After the key of 1.3.0 brought the account back: earlier messages stay on the old phone, new ones come to the
 * same chats here; the other devices are revoked unless the person turns that off, and the key can go behind
 * the fingerprint.
 */
function RestoredStep({
  handle,
  keyBytes,
  language,
  onOpen,
  others,
  stopOf,
}: {
  handle: string
  keyBytes: Uint8Array
  language: string
  onOpen(handle: string): Promise<void>
  others: number
  stopOf(error: unknown): 'offline' | 'later' | 'failed'
}) {
  const keyCopy = recoveryKeyCopy(language)
  const palette = usePalette()
  const canSave = fingerprintAvailable()
  const [revoke, setRevoke] = useState(others > 0)
  const [save, setSave] = useState(canSave)
  const [state, setState] = useState<'idle' | 'working' | 'offline' | 'later' | 'failed'>('idle')

  async function onContinue() {
    setState('working')
    try {
      if (save) await saveAccountKeyUnderFingerprint(keyBytes, keyCopy.fingerprintPrompt)
      if (revoke) await revokeAllOtherDevices(keyBytes)
      await onOpen(handle)
    } catch (error) {
      setState(stopOf(error))
    }
  }

  const working = state === 'working'
  return (
    <View style={styles.fill}>
      <ScrollView contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false} style={styles.fill}>
        <View style={styles.intro}>
          <Icon color={palette.semantic.success.fg} name="check-circle" size={40} />
          <Txt accessibilityRole="header" variant="title1">
            {keyCopy.restoredTitle}
          </Txt>
          <Txt tone="secondary" variant="subhead">
            {keyCopy.restoredLead}
          </Txt>
          <Txt tone="secondary" variant="subhead">
            {keyCopy.restoredRequests}
          </Txt>
        </View>
        {/* The search by @name as Edge has it: off after a deletion, so the person can turn it on here or in Menu. */}
        <ChatsUiFindableRow language={language} />
        {others > 0 ? (
          <View style={[styles.savedRow, { backgroundColor: palette.sunken, borderColor: palette.border }]}>
            <Txt style={styles.fill} variant="bodyStrong">
              {keyCopy.revokeOthers(others)}
            </Txt>
            <InfoButton body={keyCopy.revokeInfo} closeLabel={okIn(language)} title={keyCopy.revokeOthers(others)} />
            <Toggle
              accessibilityLabel={keyCopy.revokeOthers(others)}
              disabled={working}
              onChange={setRevoke}
              value={revoke}
            />
          </View>
        ) : null}
        {canSave ? (
          <View style={[styles.savedRow, { backgroundColor: palette.sunken, borderColor: palette.border }]}>
            <Txt style={styles.fill} variant="bodyStrong">
              {keyCopy.fingerprint}
            </Txt>
            <InfoButton body={keyCopy.fingerprintInfo} closeLabel={okIn(language)} title={keyCopy.fingerprint} />
            <Toggle accessibilityLabel={keyCopy.fingerprint} disabled={working} onChange={setSave} value={save} />
          </View>
        ) : null}
      </ScrollView>
      <View style={styles.footer}>
        {state === 'offline' || state === 'later' || state === 'failed' ? (
          <StatusLine color={palette.semantic.warning.fg} icon={state === 'later' ? 'clock' : 'warning-circle'}>
            {keyCopy[state]}
          </StatusLine>
        ) : null}
        <Button disabled={working} loading={working} onPress={() => void onContinue()}>
          {working && revoke ? keyCopy.revoking : keyCopy.continue}
        </Button>
      </View>
    </View>
  )
}

function noop() {}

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
  back: { alignSelf: 'flex-start', marginLeft: -space[2] },
  card: { gap: space[3] },
  center: { alignItems: 'center', gap: space[3], justifyContent: 'center' },
  codeField: {
    letterSpacing: 1,
    minHeight: 96,
    paddingHorizontal: space[3],
    paddingVertical: space[3],
    textAlignVertical: 'top',
  },
  field: { borderRadius: radius.md, borderWidth: 1 },
  fill: { flex: 1 },
  footer: { gap: space[2], paddingTop: space[3] },
  handleField: { alignItems: 'center', flexDirection: 'row', paddingLeft: space[3] },
  input: { flex: 1, paddingLeft: space[1], paddingRight: space[3], paddingVertical: space[3] },
  intro: { gap: space[1] },
  line: { alignItems: 'center', flexDirection: 'row', gap: space[2] },
  savedRow: {
    alignItems: 'center',
    borderRadius: radius.md,
    borderWidth: 1,
    flexDirection: 'row',
    gap: space[3],
    paddingHorizontal: space[4],
    paddingVertical: space[3],
  },
  scroll: { gap: space[6], paddingBottom: space[4], paddingTop: space[6] },
  status: { alignItems: 'flex-start', gap: space[3] },
  titleRow: { alignItems: 'center', flexDirection: 'row', gap: space[2] },
  underBack: { paddingTop: space[1] },
})
