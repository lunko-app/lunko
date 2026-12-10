import Ionicons from '@expo/vector-icons/Ionicons'
import { useStore } from '@nanostores/react'
import { Button } from 'heroui-native/button'
import { useEffect, useState } from 'react'
import { ActivityIndicator, Platform, Pressable, ScrollView, Text, TextInput, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { saveAccount } from '@/features/account/data-access/account-store'
import {
  checkHandle,
  claimHandle,
  EdgeBusyError,
  EdgeUnreachableError,
  type HandleReason,
} from '@/features/account/data-access/edge-account'
import { type HandleProblem, handleProblem, handleVariants, normalizeHandle } from '@/features/account/util/handle'
import { $pendingInvite } from '@/features/chats/data-access/pending-invite'
import { INVITE_COPY } from '@/features/chats/invite-copy'
import {
  languageName,
  languageOwnName,
  PHONE_READER_LANGUAGE,
  signInLanguages,
} from '@/features/chats/util/reader-language'
import { useKeyboardOverlap } from '@/features/chats/data-access/use-keyboard-overlap'
import { onboardingCopy, type OnboardingCopy } from '@/features/onboarding/onboarding-copy'
import { useTheme } from '@/features/shell/data-access/use-theme'
import { copyIn, toUiLanguage } from '@/i18n/language'

// Sign-in in two screens (F-01): the language, then the handle and the display name. No wallet,
// no e-mail, no phone number. The device key is created when the handle is claimed.

/** Status colours that keep 4.5:1 contrast on both themes: caution (amber) and calm (green). */
function useStatusColors() {
  const { isDark } = useTheme()
  return isDark ? { calm: '#34D399', caution: '#FBBF24' } : { calm: '#047857', caution: '#B45309' }
}

/** Sign-in. `initialLanguage` only for the developer-mode preview (app/tools/welcome.tsx); people start in the phone's. */
export function OnboardingFeature({ initialLanguage }: { initialLanguage?: string } = {}) {
  const [step, setStep] = useState<'language' | 'handle'>('language')
  const [language, setLanguage] = useState(initialLanguage ?? PHONE_READER_LANGUAGE)
  const copy = onboardingCopy(language)
  // Sign-in has no header and no tab bar, so the screen keeps clear of the system bars itself. A plain
  // View: Uniwind gives `className` to React Native's own components only, not to SafeAreaView.
  const insets = useSafeAreaInsets()
  // Android 15+ draws edge to edge and no longer resizes for the keyboard: pad by the covered part.
  const { onLayout: onKeyboardLayout, overlap: keyboardOverlap, ref: keyboardRef } = useKeyboardOverlap()

  return (
    <View
      className="flex-1 bg-white dark:bg-black"
      onLayout={onKeyboardLayout}
      ref={keyboardRef}
      style={{ paddingBottom: Math.max(insets.bottom, keyboardOverlap), paddingTop: insets.top }}
    >
      {step === 'language' ? (
        <LanguageStep copy={copy} language={language} onChange={setLanguage} onNext={() => setStep('handle')} />
      ) : (
        <HandleStep copy={copy} language={language} onBack={() => setStep('language')} />
      )}
    </View>
  )
}

function LanguageStep({
  copy,
  language,
  onChange,
  onNext,
}: {
  copy: OnboardingCopy
  language: string
  onChange(code: string): void
  onNext(): void
}) {
  const { tintColor, mutedColor } = useTheme()

  return (
    <View className="flex-1">
      <ScrollView className="flex-1" contentContainerClassName="gap-6 px-5 pb-6 pt-10">
        {/* Lunko greets here with a canonical still once one is approved; never a drawn stand-in. */}
        <View className="gap-1">
          <Text accessibilityRole="header" className="text-3xl font-bold text-neutral-900 dark:text-white">
            {copy.greeting}
          </Text>
          <Text className="text-base text-neutral-600 dark:text-neutral-400">{copy.tagline}</Text>
        </View>

        <InviteWaiting language={language} />

        <View className="gap-1">
          <Text className="text-lg font-semibold text-neutral-900 dark:text-white">{copy.languageTitle}</Text>
          <Text className="text-sm text-neutral-600 dark:text-neutral-400">{copy.languageHint}</Text>
        </View>

        <View accessibilityRole="radiogroup" className="gap-2">
          {signInLanguages().map((code) => {
            const selected = code === language
            const ownName = languageOwnName(code)
            const englishName = languageName(code)
            return (
              <Pressable
                accessibilityLabel={ownName === englishName ? ownName : `${ownName}, ${englishName}`}
                accessibilityRole="radio"
                accessibilityState={{ checked: selected }}
                className={`flex-row items-center gap-3 rounded-2xl border px-4 py-3 ${
                  selected ? 'border-sky-500 bg-sky-50 dark:bg-sky-950' : 'border-neutral-200 dark:border-neutral-800'
                }`}
                key={code}
                onPress={() => onChange(code)}
              >
                <Ionicons
                  color={selected ? tintColor : mutedColor}
                  name={selected ? 'radio-button-on' : 'radio-button-off'}
                  size={20}
                />
                <Text className="flex-1 text-base text-neutral-900 dark:text-white">{ownName}</Text>
                {ownName === englishName ? null : (
                  <Text className="text-sm text-neutral-500 dark:text-neutral-400">{englishName}</Text>
                )}
              </Pressable>
            )
          })}
        </View>
      </ScrollView>
      <View className="border-t border-neutral-200 px-5 py-3 dark:border-neutral-800">
        <Button onPress={onNext}>{copy.next}</Button>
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
  { status: 'idle' } | { status: 'working' } | { status: 'offline' } | { status: 'later' } | { status: 'failed' }

/** A friend's invite opened LUNKO before sign-in: it waits, and the chat opens after the handle (T-212). */
function InviteWaiting({ language }: { language: string }) {
  const pending = useStore($pendingInvite)
  const { iconColor, indicatorColor } = useTheme()
  if (!pending) return null
  return (
    <View
      accessibilityRole="text"
      className="flex-row items-center gap-2 self-start rounded-full px-4 py-2"
      style={{ backgroundColor: indicatorColor }}
    >
      <Ionicons color={iconColor.selected} name="mail-open-outline" size={18} />
      <Text className="text-sm font-semibold" style={{ color: iconColor.selected }}>
        {copyIn(INVITE_COPY, toUiLanguage(language)).waiting}
      </Text>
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

function HandleStep({ copy, language, onBack }: { copy: OnboardingCopy; language: string; onBack(): void }) {
  const { foregroundColor, mutedColor } = useTheme()
  const [input, setInput] = useState('')
  const [displayName, setDisplayName] = useState('')
  // The answer of the live check, kept with the handle it was given for.
  const [checked, setChecked] = useState<{ handle: string; check: Check } | null>(null)
  const [submit, setSubmit] = useState<Submit>({ status: 'idle' })
  const handle = normalizeHandle(input)
  const problem = handleProblem(handle)
  const working = submit.status === 'working'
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
      if (!('handle' in result)) {
        const variants = await freeVariantsOf(handle)
        setChecked({ check: { reason: result.status, status: 'unavailable', variants }, handle })
        setSubmit({ status: 'idle' })
        return
      }
      // A device key keeps the handle it registered first, so `key_has_name` signs in with that one.
      await saveAccount({ displayName, handle: result.handle, language })
    } catch (error) {
      setSubmit({ status: stopOf(error) })
    }
  }

  const canContinue = !problem && check.status !== 'unavailable' && check.status !== 'invalid' && !working

  return (
    <View className="flex-1">
      <ScrollView
        className="flex-1"
        contentContainerClassName="gap-6 px-5 pb-6 pt-4"
        keyboardShouldPersistTaps="handled"
      >
        <Pressable
          accessibilityLabel={copy.back}
          accessibilityRole="button"
          className="-ml-1 self-start p-1"
          disabled={working}
          hitSlop={8}
          onPress={onBack}
        >
          <Ionicons color={foregroundColor} name="chevron-back" size={26} />
        </Pressable>

        <View className="gap-1">
          <Text accessibilityRole="header" className="text-3xl font-bold text-neutral-900 dark:text-white">
            {copy.handleTitle}
          </Text>
          <Text className="text-sm text-neutral-600 dark:text-neutral-400">{copy.handleHint}</Text>
        </View>

        <View className="gap-2">
          <View className="flex-row items-center rounded-2xl border border-neutral-300 px-4 dark:border-neutral-700">
            <Text className="text-lg text-neutral-500 dark:text-neutral-400">@</Text>
            <TextInput
              accessibilityHint={copy.handleHint}
              accessibilityLabel={copy.handleLabel}
              autoCapitalize="none"
              autoComplete="off"
              autoCorrect={false}
              autoFocus
              className="flex-1 py-3 pl-1 text-lg text-neutral-900 dark:text-white"
              editable={!working}
              importantForAutofill="no"
              // Android keeps the person's own keyboard: a password type opens a vendor's secure
              // keyboard instead (MIUI). The hint under the field answers the first non-latin letter.
              keyboardType={Platform.OS === 'ios' ? 'ascii-capable' : 'default'}
              maxLength={32}
              onChangeText={changeHandle}
              placeholder="handle"
              placeholderTextColor={mutedColor}
              returnKeyType="next"
              spellCheck={false}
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
        </View>

        <View className="gap-2">
          <Text className="text-base font-semibold text-neutral-900 dark:text-white">{copy.displayNameTitle}</Text>
          <TextInput
            accessibilityHint={copy.displayNameHint}
            accessibilityLabel={copy.displayNameTitle}
            className="rounded-2xl border border-neutral-300 px-4 py-3 text-lg text-neutral-900 dark:border-neutral-700 dark:text-white"
            editable={!working}
            maxLength={40}
            onChangeText={setDisplayName}
            placeholder={handle || copy.displayNameTitle}
            placeholderTextColor={mutedColor}
            returnKeyType="done"
            value={displayName}
          />
          <Text className="text-sm text-neutral-600 dark:text-neutral-400">{copy.displayNameHint}</Text>
        </View>

        <View className="flex-row items-center gap-2">
          <Ionicons color={mutedColor} name="lock-closed-outline" size={16} />
          <Text className="flex-1 text-sm text-neutral-600 dark:text-neutral-400">{copy.privacy}</Text>
        </View>
      </ScrollView>

      <View className="gap-2 border-t border-neutral-200 px-5 py-3 dark:border-neutral-800">
        <SubmitStatus copy={copy} submit={submit} />
        <Button isDisabled={!canContinue} onPress={() => void onContinue()}>
          {working ? copy.creatingKeys : copy.continue}
        </Button>
      </View>
    </View>
  )
}

/** What the claim's stop tells the person, above the button: no internet, try again later, or something else. */
export function SubmitStatus({ copy, submit }: { copy: OnboardingCopy; submit: Submit }) {
  const { caution } = useStatusColors()
  if (submit.status !== 'offline' && submit.status !== 'later' && submit.status !== 'failed') return null
  return (
    <StatusLine color={caution} icon={submit.status === 'later' ? 'time-outline' : 'alert-circle-outline'}>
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
  const { mutedColor } = useTheme()
  const { calm, caution } = useStatusColors()
  if (problem) {
    return (
      <StatusLine color={caution} icon="alert-circle-outline">
        {copy.problems[problem]}
      </StatusLine>
    )
  }
  switch (check.status) {
    case 'checking':
      return (
        <View className="flex-row items-center gap-2">
          <ActivityIndicator color={mutedColor} size="small" />
          <Text className="text-sm text-neutral-600 dark:text-neutral-400">{copy.checking}</Text>
        </View>
      )
    case 'free':
      return (
        <StatusLine color={calm} icon="checkmark-circle-outline">
          {copy.free(handle)}
        </StatusLine>
      )
    case 'unavailable':
      return (
        <View className="gap-2">
          <StatusLine color={caution} icon="alert-circle-outline">
            {copy.unavailable[check.reason]}
          </StatusLine>
          {check.variants.length > 0 ? (
            <View className="flex-row flex-wrap items-center gap-2">
              <Text className="text-sm text-neutral-600 dark:text-neutral-400">{copy.freeVariants}</Text>
              {check.variants.map((variant) => (
                <Pressable
                  accessibilityRole="button"
                  className="rounded-full border border-neutral-300 px-3 py-1 dark:border-neutral-700"
                  key={variant}
                  onPress={() => onPick(variant)}
                >
                  <Text className="text-sm text-neutral-900 dark:text-white">@{variant}</Text>
                </Pressable>
              ))}
            </View>
          ) : null}
        </View>
      )
    case 'invalid':
      return (
        <StatusLine color={caution} icon="alert-circle-outline">
          {check.rule ? copy.problems[check.rule] : copy.invalid}
        </StatusLine>
      )
    case 'later':
      return (
        <StatusLine color={caution} icon="time-outline">
          {copy.later}
        </StatusLine>
      )
    case 'offline':
      return (
        <StatusLine color={caution} icon="cloud-offline-outline">
          {copy.offline}
        </StatusLine>
      )
    case 'failed':
      return (
        <StatusLine color={caution} icon="alert-circle-outline">
          {copy.failed}
        </StatusLine>
      )
    default:
      return null
  }
}

/** A status with its meaning in words; the colour and the icon only repeat it. */
function StatusLine({
  children,
  color,
  icon,
}: {
  children: string
  color: string
  icon: 'alert-circle-outline' | 'checkmark-circle-outline' | 'cloud-offline-outline' | 'time-outline'
}) {
  return (
    <View accessibilityLiveRegion="polite" className="flex-row items-center gap-2">
      <Ionicons color={color} name={icon} size={18} />
      <Text className="flex-1 text-sm" style={{ color }}>
        {children}
      </Text>
    </View>
  )
}
