import { useStore } from '@nanostores/react'
import { useEffect, useState } from 'react'
import { ActivityIndicator, Linking, Platform, Pressable, ScrollView, StyleSheet, TextInput, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import {
  checkHandle,
  claimHandle,
  EdgeBusyError,
  EdgeUnreachableError,
  type HandleReason,
  requestSkrChallenge,
} from '@/features/account/data-access/edge-account'
import { peekDeviceKey } from '@/features/account/data-access/device-key'
import { keepSignInLanguage, signInLanguage } from '@/features/account/data-access/sign-in-language'
import { useLeftoverWipe } from '@/features/account/data-access/use-leftover-wipe'
import { useWiping } from '@/features/account/data-access/use-wiping'
import { type HandleProblem, handleProblem, handleVariants, normalizeHandle } from '@/features/account/util/handle'
import { AccountUiLanguageList } from '@/features/account/ui/account-ui-language-list'
import { $pendingInvite } from '@/features/chats/data-access/pending-invite'
import { useKeyboardOverlap } from '@/features/chats/data-access/use-keyboard-overlap'
import { INVITE_COPY } from '@/features/chats/invite-copy'
import { PHONE_READER_LANGUAGE } from '@/features/chats/util/reader-language'
import { onboardingCopy, type OnboardingCopy } from '@/features/onboarding/onboarding-copy'
import { type NewAccount, recoveryCopy, RecoveryKeyStep, RestoreStep } from '@/features/onboarding/onboarding-recovery'
import { useWalletChallengeSigner } from '@/features/wallet/data-access/use-wallet-challenge-signer'
import { isWalletClosedByPerson, isWalletNotFound } from '@/features/wallet/util/wallet-errors'
import { copyIn, toUiLanguage } from '@/i18n/language'
import { legalUrl } from '@/i18n/legal-urls'
import { Button, IconButton, LinkText } from '@/ui/button'
import { Chip } from '@/ui/controls'
import { Icon, type IconName } from '@/ui/icon'
import { KIT_COPY } from '@/ui/kit-copy'
import { radius, space, usePalette } from '@/ui/look'
import { InfoButton } from '@/ui/sheet'
import { Card, Screen } from '@/ui/surface'
import { textStyle, Txt } from '@/ui/text'

// Sign-in: the language, then the handle and the display name, then the recovery key. No wallet,
// no e-mail, no phone number. The device key is created when the handle is claimed, and the account
// opens once the person has saved its recovery key. «I already have an account», on the first two
// screens, brings an account back with its @name and recovery key instead. Every screen is the Veil's,
// like every other screen: the canvas and its light, cards, the theme's accent on the main button and
// the chosen language. An explanation waits under (i).

type Step =
  | { name: 'language' }
  | { name: 'handle' }
  | { name: 'key'; account: NewAccount }
  | { name: 'restore'; from: 'language' | 'handle' }

/** Status colours with 4.5:1 contrast in Daylight and Twilight: calm (green) and caution (amber). */
function useStatusColors() {
  const { semantic } = usePalette()
  return { calm: semantic.success.fg, caution: semantic.warning.fg }
}

/** The (i)'s button in the language the person picked here, before the account keeps one. */
function okIn(language: string): string {
  return copyIn(KIT_COPY, toUiLanguage(language)).ok
}

/** Sign-in. `initialLanguage` only for the developer-mode preview (app/tools/welcome.tsx); people start in the language they picked earlier in this sign-in, else in the phone's. */
/** The language rows a phone screen shows before any scroll; the phone's own language is the first. */
const LANGUAGES_FIRST_DRAWN = 10

export function OnboardingFeature({ initialLanguage }: { initialLanguage?: string } = {}) {
  const [step, setStep] = useState<Step>({ name: 'language' })
  // The pick is kept at once: an app closed later in sign-in opens the account in it (sign-in-language.ts).
  const [language, setLanguage] = useState(() => initialLanguage ?? signInLanguage() ?? PHONE_READER_LANGUAGE)
  const pickLanguage = (code: string) => {
    if (!initialLanguage) keepSignInLanguage(code)
    setLanguage(code)
  }
  const copy = onboardingCopy(language)
  // Sign-in has no header and no tab bar: the screen keeps clear of the status bar (Screen) and of the
  // navigation bar itself.
  const insets = useSafeAreaInsets()
  // Android 15+ draws edge to edge and no longer resizes for the keyboard: pad by the covered part.
  const { onLayout: onKeyboardLayout, overlap: keyboardOverlap, ref: keyboardRef } = useKeyboardOverlap()
  // Right after a wipe the welcome screen shows at once; its buttons wait until the wipe is over.
  const wiping = useWiping()

  // A sign-up that stopped at its recovery key (the app was closed there) goes on from the key: this
  // phone's key already has the @name, which the handle step would only show as taken. The display
  // name typed then is gone; the person can add one in Menu.
  useEffect(() => {
    if (initialLanguage) return
    let live = true
    peekDeviceKey()
      .then((own) => {
        const handle = own?.handle
        if (!live || !handle) return
        setStep((now) => (now.name === 'language' ? { account: { displayName: '', handle }, name: 'key' } : now))
      })
      .catch(() => undefined)
    return () => {
      live = false
    }
  }, [initialLanguage])

  return (
    <Screen contentStyle={styles.screen} scroll={false}>
      <View
        onLayout={onKeyboardLayout}
        ref={keyboardRef}
        style={[styles.fill, { paddingBottom: Math.max(insets.bottom, keyboardOverlap) }]}
      >
        {step.name === 'language' ? (
          <LanguageStep
            copy={copy}
            language={language}
            onChange={pickLanguage}
            onNext={() => setStep({ name: 'handle' })}
            onRestore={() => setStep({ from: 'language', name: 'restore' })}
            waiting={wiping}
          />
        ) : step.name === 'handle' ? (
          <HandleStep
            copy={copy}
            language={language}
            onBack={() => setStep({ name: 'language' })}
            onClaimed={(account) => setStep({ account, name: 'key' })}
            onRestore={() => setStep({ from: 'handle', name: 'restore' })}
          />
        ) : step.name === 'key' ? (
          <RecoveryKeyStep account={step.account} language={language} />
        ) : (
          <RestoreStep
            copy={copy}
            language={language}
            onBack={() => setStep(step.from === 'language' ? { name: 'language' } : { name: 'handle' })}
            stopOf={stopOf}
          />
        )}
      </View>
    </Screen>
  )
}

function LanguageStep({
  copy,
  language,
  onChange,
  onNext,
  onRestore,
  waiting = false,
}: {
  copy: OnboardingCopy
  language: string
  onChange(code: string): void
  onNext(): void
  onRestore(): void
  /** This phone is still being wiped: the buttons wait. */
  waiting?: boolean
}) {
  const { leftover, wipeAgain, working } = useLeftoverWipe()
  return (
    <View style={styles.fill}>
      <ScrollView contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false} style={styles.fill}>
        {/* Lunko greets here with a canonical still once one is approved; never a drawn stand-in. */}
        <View style={styles.intro}>
          <Txt accessibilityRole="header" variant="title1">
            {copy.greeting}
          </Txt>
          <Txt tone="secondary">{copy.tagline}</Txt>
        </View>

        <InviteWaiting language={language} />

        <View style={styles.titleRow}>
          <Txt style={styles.fill} variant="title3">
            {copy.languageTitle}
          </Txt>
          <InfoButton body={copy.languageHint} closeLabel={okIn(language)} title={copy.languageTitle} />
        </View>

        <AccountUiLanguageList firstDrawn={LANGUAGES_FIRST_DRAWN} onSelect={onChange} selected={language} />
      </ScrollView>
      <View style={styles.footer}>
        {leftover && !waiting ? (
          <View style={styles.leftover}>
            <Txt style={styles.fill} tone="secondary" variant="subhead">
              {copy.leftoverWipe}
            </Txt>
            <Button kind="secondary" loading={working} onPress={() => void wipeAgain()} size="small">
              {copy.wipeAgain}
            </Button>
          </View>
        ) : null}
        <OnboardingLegalLinks copy={copy} language={language} />
        <Button loading={waiting || working} onPress={onNext}>
          {copy.next}
        </Button>
        {waiting ? null : <HaveAccountLink language={language} onPress={onRestore} />}
      </View>
    </View>
  )
}

export type Check =
  | { status: 'idle' }
  | { status: 'checking' }
  | { status: 'free' }
  | { status: 'unavailable'; reason: HandleReason; variants: string[] }
  /** Edge's rules refuse the handle; `rule` is null for one this version does not know yet. */
  | { status: 'invalid'; rule: HandleProblem | null }
  /** Edge cannot check names right now and asks to try again in a minute. */
  | { status: 'later' }
  | { status: 'offline' }
  | { status: 'failed' }

export type Submit =
  | { status: 'idle' }
  | { status: 'working' }
  | { status: 'claiming_skr' }
  | { status: 'skr_not_owner'; handle: string }
  | { status: 'skr_cancelled' }
  | { status: 'skr_no_wallet' }
  | { status: 'offline' }
  | { status: 'later' }
  | { status: 'failed' }

/** A friend's invite opened LUNKO before sign-in: it waits, and the chat opens after the handle. */
function InviteWaiting({ language }: { language: string }) {
  const pending = useStore($pendingInvite)
  const palette = usePalette()
  if (!pending) return null
  return (
    <View accessibilityRole="text" style={[styles.invite, { backgroundColor: palette.accentTint }]}>
      <Icon color={palette.accentText} name="envelope-open" size={18} />
      <Txt color={palette.accentText} variant="subhead" weight={700}>
        {copyIn(INVITE_COPY, toUiLanguage(language)).waiting}
      </Txt>
    </View>
  )
}

/** What a failed check or claim tells the person: no internet, try again in a minute, or something else. */
export function stopOf(error: unknown): 'offline' | 'later' | 'failed' {
  if (error instanceof EdgeUnreachableError) return 'offline'
  return error instanceof EdgeBusyError ? 'later' : 'failed'
}

/** The live check's line under the field, unless the claim's line by the button already says the same. */
export function fieldCheckOf(check: Check, submit: Submit): Check {
  return submit.status === check.status ? { status: 'idle' } : check
}

/** Up to three free variants of a taken handle, asked one by one so Edge's limit is not hit. */
async function freeVariantsOf(handle: string, signal?: AbortSignal): Promise<string[]> {
  const free: string[] = []
  for (const variant of handleVariants(handle)) {
    if (free.length === 3 || signal?.aborted) break
    try {
      if ((await checkHandle(variant, signal)).available) free.push(variant)
    } catch {
      break
    }
  }
  return free
}

/** The quiet second action of sign-in: an account that exists comes back with its recovery key. */
function HaveAccountLink({ language, onPress }: { language: string; onPress(): void }) {
  return (
    <View style={styles.haveAccount}>
      <LinkText onPress={onPress}>{recoveryCopy(language).haveAccount}</LinkText>
    </View>
  )
}

function HandleStep({
  copy,
  language,
  onBack,
  onClaimed,
  onRestore,
}: {
  copy: OnboardingCopy
  language: string
  onBack(): void
  onClaimed(account: NewAccount): void
  onRestore(): void
}) {
  const palette = usePalette()
  const signChallenge = useWalletChallengeSigner()
  const field = { backgroundColor: palette.sunken, borderColor: palette.border }
  const [input, setInput] = useState('')
  const [displayName, setDisplayName] = useState('')
  // The answer of the live check, kept with the handle it was given for.
  const [checked, setChecked] = useState<{ handle: string; check: Check } | null>(null)
  const [submit, setSubmit] = useState<Submit>({ status: 'idle' })
  const handle = normalizeHandle(input)
  const problem = handleProblem(handle)
  const working = submit.status === 'working' || submit.status === 'claiming_skr'
  const check: Check = problem
    ? { status: 'idle' }
    : checked?.handle === handle
      ? checked.check
      : { status: 'checking' }

  // A live check after the person stops typing; a newer keystroke cancels the older check.
  useEffect(() => {
    if (problem) return
    const controller = new AbortController()
    const timer = setTimeout(() => {
      checkHandle(handle, controller.signal)
        .then(async (result) => {
          if (result.available) return setChecked({ check: { status: 'free' }, handle })
          if (result.reason === 'invalid')
            return setChecked({ check: { rule: result.rule, status: 'invalid' }, handle })
          const variants = await freeVariantsOf(handle, controller.signal)
          if (controller.signal.aborted) return
          setChecked({ check: { reason: result.reason, status: 'unavailable', variants }, handle })
        })
        .catch((error: unknown) => {
          if (controller.signal.aborted) return
          setChecked({ check: { status: stopOf(error) }, handle })
        })
    }, 400)
    return () => {
      clearTimeout(timer)
      controller.abort()
    }
  }, [handle, problem])

  /** A new handle: what the last claim said was about the old one. */
  function changeHandle(text: string) {
    setInput(text)
    if (submit.status !== 'idle' && !working) setSubmit({ status: 'idle' })
  }

  async function onContinue() {
    if (problem || working) return
    setSubmit({ status: 'working' })
    try {
      const result = await claimHandle(handle)
      if (result.status === 'invalid') {
        setChecked({ check: { rule: result.rule, status: 'invalid' }, handle })
        setSubmit({ status: 'idle' })
        return
      }
      if (result.status === 'skr_not_owner') {
        setSubmit({ handle, status: 'skr_not_owner' })
        return
      }
      if (!('handle' in result)) {
        const variants = await freeVariantsOf(handle)
        setChecked({ check: { reason: result.status, status: 'unavailable', variants }, handle })
        setSubmit({ status: 'idle' })
        return
      }
      // A device key keeps the handle it registered first, so `key_has_name` signs in with that one.
      // The account opens on the next screen, once its recovery key is saved.
      onClaimed({ displayName, handle: result.handle })
    } catch (error) {
      setSubmit({ status: stopOf(error) })
    }
  }

  async function onClaimSkr() {
    if (problem || working) return
    const target = handle
    setSubmit({ status: 'claiming_skr' })
    try {
      const challenge = await requestSkrChallenge(target)
      const signed = await signChallenge(challenge)
      const result = await claimHandle(target, signed)
      if (result.status === 'skr_not_owner') {
        setSubmit({ handle: target, status: 'skr_not_owner' })
        return
      }
      if (result.status === 'invalid') {
        setChecked({ check: { rule: result.rule, status: 'invalid' }, handle: target })
        setSubmit({ status: 'idle' })
        return
      }
      if (!('handle' in result)) {
        const variants = await freeVariantsOf(target)
        setChecked({ check: { reason: result.status, status: 'unavailable', variants }, handle: target })
        setSubmit({ status: 'idle' })
        return
      }
      onClaimed({ displayName, handle: result.handle })
    } catch (error) {
      if (isWalletClosedByPerson(error)) {
        setSubmit({ status: 'skr_cancelled' })
      } else if (isWalletNotFound(error)) {
        setSubmit({ status: 'skr_no_wallet' })
      } else {
        setSubmit({ status: stopOf(error) })
      }
    }
  }

  const heldForSkr = !problem && check.status === 'unavailable' && check.reason === 'held_for_skr'
  const canContinue =
    !problem && (heldForSkr || (check.status !== 'unavailable' && check.status !== 'invalid')) && !working

  return (
    <View style={styles.fill}>
      <ScrollView
        contentContainerStyle={[styles.scroll, styles.underBack]}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
        style={styles.fill}
      >
        <View style={styles.back}>
          <IconButton accessibilityLabel={copy.back} icon="caret-left" onPress={working ? noop : onBack} />
        </View>

        <View style={styles.intro}>
          <Txt accessibilityRole="header" variant="title1">
            {copy.handleTitle}
          </Txt>
          <Txt tone="secondary" variant="subhead">
            {copy.handleHint}
          </Txt>
        </View>

        <Card style={styles.card}>
          <View style={[styles.field, styles.handleField, field]}>
            <Txt tone="tertiary">@</Txt>
            <TextInput
              accessibilityHint={copy.handleHint}
              accessibilityLabel={copy.handleLabel}
              autoCapitalize="none"
              autoComplete="off"
              autoCorrect={false}
              autoFocus
              editable={!working}
              importantForAutofill="no"
              // Android keeps the person's own keyboard: a password type opens a vendor's secure
              // keyboard instead (MIUI). The hint under the field answers the first non-latin letter.
              keyboardType={Platform.OS === 'ios' ? 'ascii-capable' : 'default'}
              maxLength={32}
              onChangeText={changeHandle}
              placeholder={copy.handlePlaceholder}
              placeholderTextColor={palette.text3}
              returnKeyType="next"
              selectionColor={palette.accent}
              spellCheck={false}
              style={[styles.input, textStyle('body', 500), { color: palette.text }]}
              textContentType="none"
              value={input}
            />
          </View>
          <HandleStatus
            check={fieldCheckOf(check, submit)}
            copy={copy}
            handle={handle}
            problem={input.length === 0 ? null : problem}
            onPick={changeHandle}
          />
        </Card>

        <Card style={styles.card}>
          <View style={styles.titleRow}>
            <Txt style={styles.fill} variant="bodyStrong">
              {copy.displayNameTitle}
            </Txt>
            <InfoButton body={copy.displayNameHint} closeLabel={okIn(language)} title={copy.displayNameTitle} />
          </View>
          <TextInput
            accessibilityHint={copy.displayNameHint}
            accessibilityLabel={copy.displayNameTitle}
            editable={!working}
            maxLength={40}
            onChangeText={setDisplayName}
            placeholder={handle || copy.displayNameTitle}
            placeholderTextColor={palette.text3}
            returnKeyType="done"
            selectionColor={palette.accent}
            style={[styles.field, styles.nameField, textStyle('body', 500), field, { color: palette.text }]}
            value={displayName}
          />
        </Card>

        <View style={styles.privacy}>
          <Icon color={palette.text3} name="lock" size={16} />
          <Txt style={styles.fill} tone="secondary" variant="subhead">
            {copy.privacy}
          </Txt>
        </View>
      </ScrollView>

      <View style={styles.footer}>
        <SubmitStatus copy={copy} submit={submit} />
        <OnboardingLegalLinks copy={copy} language={language} />
        <Button
          disabled={!canContinue}
          icon={heldForSkr && !working ? 'wallet' : undefined}
          onPress={() => void (heldForSkr ? onClaimSkr() : onContinue())}
        >
          {submit.status === 'claiming_skr'
            ? copy.claimingSkr
            : working
              ? copy.creatingKeys
              : heldForSkr
                ? copy.claimSkr
                : copy.continue}
        </Button>
        {working ? null : <HaveAccountLink language={language} onPress={onRestore} />}
      </View>
    </View>
  )
}

/** Pre-use end-user Terms of Use and Privacy Policy links in the chosen language before account creation. */
export function OnboardingLegalLinks({ copy, language }: { copy: OnboardingCopy; language: string }) {
  const palette = usePalette()
  return (
    <View style={styles.legalRow}>
      <Txt align="center" tone="secondary" variant="footnote">
        {`${copy.legalLead} `}
      </Txt>
      <Pressable accessibilityRole="link" hitSlop={8} onPress={() => void Linking.openURL(legalUrl('terms', language))}>
        <Txt color={palette.accentText} style={styles.legalLink} variant="footnote" weight={600}>
          {copy.termsLink}
        </Txt>
      </Pressable>
      <Txt align="center" tone="secondary" variant="footnote">
        {` ${copy.legalAnd} `}
      </Txt>
      <Pressable
        accessibilityRole="link"
        hitSlop={8}
        onPress={() => void Linking.openURL(legalUrl('privacy', language))}
      >
        <Txt color={palette.accentText} style={styles.legalLink} variant="footnote" weight={600}>
          {copy.privacyLink}
        </Txt>
      </Pressable>
    </View>
  )
}

function noop() {}

/** What the claim's stop tells the person, above the button: no internet, try again later, or something else. */
export function SubmitStatus({ copy, submit }: { copy: OnboardingCopy; submit: Submit }) {
  const { caution } = useStatusColors()
  if (submit.status === 'skr_not_owner') {
    return (
      <StatusLine color={caution} icon="warning-circle">
        {copy.skrNotOwner(submit.handle)}
      </StatusLine>
    )
  }
  if (submit.status === 'skr_cancelled') {
    return (
      <StatusLine color={caution} icon="warning-circle">
        {copy.skrCancelled}
      </StatusLine>
    )
  }
  if (submit.status === 'skr_no_wallet') {
    return (
      <StatusLine color={caution} icon="warning-circle">
        {copy.skrNoWallet}
      </StatusLine>
    )
  }
  if (submit.status !== 'offline' && submit.status !== 'later' && submit.status !== 'failed') return null
  return (
    <StatusLine color={caution} icon={submit.status === 'later' ? 'clock' : 'warning-circle'}>
      {copy[submit.status]}
    </StatusLine>
  )
}

export function HandleStatus({
  check,
  copy,
  handle,
  problem,
  onPick,
}: {
  check: Check
  copy: OnboardingCopy
  handle: string
  problem: ReturnType<typeof handleProblem>
  onPick(variant: string): void
}) {
  const palette = usePalette()
  const { calm, caution } = useStatusColors()
  if (problem) {
    return (
      <StatusLine color={caution} icon="warning-circle">
        {copy.problems[problem]}
      </StatusLine>
    )
  }
  switch (check.status) {
    case 'checking':
      return (
        <View style={styles.line}>
          <ActivityIndicator color={palette.text3} size="small" />
          <Txt tone="secondary" variant="subhead">
            {copy.checking}
          </Txt>
        </View>
      )
    case 'free':
      return (
        <StatusLine color={calm} icon="check-circle">
          {copy.free(handle)}
        </StatusLine>
      )
    case 'unavailable':
      return (
        <View style={styles.status}>
          <StatusLine color={caution} icon="warning-circle">
            {copy.unavailable[check.reason]}
          </StatusLine>
          {check.variants.length > 0 ? (
            <View style={styles.variants}>
              <Txt tone="secondary" variant="subhead">
                {copy.freeVariants}
              </Txt>
              {check.variants.map((variant) => (
                <Chip key={variant} label={`@${variant}`} onPress={() => onPick(variant)} />
              ))}
            </View>
          ) : null}
        </View>
      )
    case 'invalid':
      return (
        <StatusLine color={caution} icon="warning-circle">
          {check.rule ? copy.problems[check.rule] : copy.invalid}
        </StatusLine>
      )
    case 'later':
      return (
        <StatusLine color={caution} icon="clock">
          {copy.later}
        </StatusLine>
      )
    case 'offline':
      return (
        <StatusLine color={caution} icon="warning-circle">
          {copy.offline}
        </StatusLine>
      )
    case 'failed':
      return (
        <StatusLine color={caution} icon="warning-circle">
          {copy.failed}
        </StatusLine>
      )
    default:
      return null
  }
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
  back: { alignSelf: 'flex-start', marginLeft: -space[2] },
  card: { gap: space[3] },
  field: { borderRadius: radius.md, borderWidth: 1 },
  fill: { flex: 1 },
  footer: { gap: space[2], paddingTop: space[3] },
  haveAccount: { alignItems: 'center' },
  leftover: { alignItems: 'center', flexDirection: 'row', gap: space[3] },
  handleField: { alignItems: 'center', flexDirection: 'row', paddingLeft: space[3] },
  input: { flex: 1, paddingLeft: space[1], paddingRight: space[3], paddingVertical: space[3] },
  intro: { gap: space[1] },
  invite: {
    alignItems: 'center',
    alignSelf: 'flex-start',
    borderRadius: radius.pill,
    flexDirection: 'row',
    gap: space[2],
    paddingHorizontal: space[4],
    paddingVertical: space[2],
  },
  legalLink: { textDecorationLine: 'underline' },
  legalRow: {
    alignItems: 'center',
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    paddingHorizontal: space[2],
  },
  line: { alignItems: 'center', flexDirection: 'row', gap: space[2] },
  nameField: { paddingHorizontal: space[3], paddingVertical: space[3] },
  privacy: { alignItems: 'center', flexDirection: 'row', gap: space[2] },
  screen: { paddingBottom: space[3] },
  scroll: { gap: space[6], paddingBottom: space[4], paddingTop: space[6] },
  status: { gap: space[2] },
  titleRow: { alignItems: 'center', flexDirection: 'row', gap: space[2] },
  /** The back button keeps to the top, where every other screen has it. */
  underBack: { paddingTop: space[1] },
  variants: { alignItems: 'center', flexDirection: 'row', flexWrap: 'wrap', gap: space[2] },
})
