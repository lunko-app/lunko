import { useEffect, useState } from 'react'
import { ActivityIndicator, ScrollView, StyleSheet, TextInput, View } from 'react-native'

import { useShieldedScreen } from '@/adapters/screen-shield'
import { saveAccount } from '@/features/account/data-access/account-store'
import { readRecoveryCode, restoreAccount, type RestoreResult } from '@/features/account/data-access/recovery-key'
import { RECOVERY_COPY, type RecoveryCopy } from '@/features/account/recovery-copy'
import { AccountUiRecoveryCode } from '@/features/account/ui/account-ui-recovery-code'
import { handleProblem, normalizeHandle } from '@/features/account/util/handle'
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

export function RecoveryKeyStep({ account, language }: { account: NewAccount; language: string }) {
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

/** The line above the button after a restore did not go through, in plain words. */
export function restoreLine(copy: RecoveryCopy, submit: RestoreSubmit, handle: string): string | null {
  switch (submit.status) {
    case 'bad_code':
      return copy.badCode
    case 'no_account':
      return copy.noAccount(handle)
    case 'wrong_key':
      return copy.wrongKey(handle)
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
  const palette = usePalette()
  const field = { backgroundColor: palette.sunken, borderColor: palette.border }
  const [input, setInput] = useState('')
  const [code, setCode] = useState('')
  const [submit, setSubmit] = useState<RestoreSubmit>({ status: 'idle' })
  const [askedFor, setAskedFor] = useState('')
  const handle = normalizeHandle(input)
  const problem = input.length === 0 ? null : handleProblem(handle)
  const working = submit.status === 'working'
  const canRestore = !working && input.length > 0 && !problem && code.trim().length > 0

  function edit(set: (text: string) => void) {
    return (text: string) => {
      set(text)
      if (submit.status !== 'idle' && !working) setSubmit({ status: 'idle' })
    }
  }

  async function onRestore() {
    if (!canRestore) return
    setSubmit({ status: 'working' })
    setAskedFor(handle)
    try {
      const result = await restoreAccount(handle, code)
      if (result.status !== 'restored') {
        setSubmit(result)
        return
      }
      // The display name lived on the old phone only: the @name stands in until the person sets one in Menu.
      await saveAccount({ displayName: '', handle: result.handle, language })
    } catch (error) {
      setSubmit({ status: stopOf(error) })
    }
  }

  const line = restoreLine(copy, submit, askedFor)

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
            {copy.restoreLead}
          </Txt>
        </View>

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
              returnKeyType="next"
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

        <Card style={styles.card}>
          <Txt variant="bodyStrong">{copy.title}</Txt>
          <TextInput
            accessibilityHint={copy.keyHint}
            accessibilityLabel={copy.title}
            autoCapitalize="characters"
            autoComplete="password"
            autoCorrect={false}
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
            {copy.keyHint}
          </Txt>
        </Card>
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
