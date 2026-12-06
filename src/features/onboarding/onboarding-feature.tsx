import Ionicons from '@expo/vector-icons/Ionicons'
import { Button } from 'heroui-native/button'
import { useEffect, useState } from 'react'
import { ActivityIndicator, Platform, Pressable, ScrollView, Text, TextInput, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { saveAccount } from '@/features/account/data-access/account-store'
import { checkHandle, claimHandle, EdgeUnreachableError } from '@/features/account/data-access/edge-account'
import { handleProblem, handleVariants, normalizeHandle } from '@/features/account/util/handle'
import {
  languageName,
  languageOwnName,
  PHONE_READER_LANGUAGE,
  signInLanguages,
} from '@/features/chats/util/reader-language'
import { useKeyboardOverlap } from '@/features/chats/data-access/use-keyboard-overlap'
import { onboardingCopy, type OnboardingCopy } from '@/features/onboarding/onboarding-copy'
import { useTheme } from '@/features/shell/data-access/use-theme'

// Sign-in in two screens (F-01): the language, then the handle and the display name. No wallet,
// no e-mail, no phone number. The device key is created when the handle is claimed.

/** Status colours that keep 4.5:1 contrast on both themes: caution (amber) and calm (green). */
function useStatusColors() {
  const { isDark } = useTheme()
  return isDark ? { calm: '#34D399', caution: '#FBBF24' } : { calm: '#047857', caution: '#B45309' }
}

export function OnboardingFeature() {
  const [step, setStep] = useState<'language' | 'handle'>('language')
  const [language, setLanguage] = useState(PHONE_READER_LANGUAGE)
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

type Check =
  | { status: 'idle' }
  | { status: 'checking' }
  | { status: 'free' }
  | { status: 'unavailable'; reason: 'taken' | 'reserved'; variants: string[] }
  | { status: 'offline' }
  | { status: 'failed' }

type Submit = { status: 'idle' } | { status: 'working' } | { status: 'offline' } | { status: 'failed' }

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
  const { caution } = useStatusColors()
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
          const variants = await freeVariantsOf(handle, controller.signal)
          if (controller.signal.aborted) return
          setChecked({ check: { reason: result.reason, status: 'unavailable', variants }, handle })
        })
        .catch((error: unknown) => {
          if (controller.signal.aborted) return
          setChecked({ check: { status: error instanceof EdgeUnreachableError ? 'offline' : 'failed' }, handle })
        })
    }, 400)
    return () => {
      clearTimeout(timer)
      controller.abort()
    }
  }, [handle, problem])

  async function onContinue() {
    if (problem || working) return
    setSubmit({ status: 'working' })
    try {
      const result = await claimHandle(handle)
      if (result.status === 'taken' || result.status === 'reserved') {
        const variants = await freeVariantsOf(handle)
        setChecked({ check: { reason: result.status, status: 'unavailable', variants }, handle })
        setSubmit({ status: 'idle' })
        return
      }
      // A device key keeps the handle it registered first, so `key_has_name` signs in with that one.
      await saveAccount({ displayName, handle: result.handle, language })
    } catch (error) {
      setSubmit({ status: error instanceof EdgeUnreachableError ? 'offline' : 'failed' })
    }
  }

  const canContinue = !problem && check.status !== 'unavailable' && !working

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
              keyboardType={Platform.OS === 'android' ? 'visible-password' : 'ascii-capable'}
              maxLength={32}
              onChangeText={setInput}
              placeholder="handle"
              placeholderTextColor={mutedColor}
              returnKeyType="next"
              spellCheck={false}
              textContentType="none"
              value={input}
            />
          </View>
          <HandleStatus
            check={check}
            copy={copy}
            handle={handle}
            problem={input.length === 0 ? null : problem}
            onPick={(variant) => setInput(variant)}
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
        {submit.status === 'offline' || submit.status === 'failed' ? (
          <StatusLine color={caution} icon="alert-circle-outline">
            {submit.status === 'offline' ? copy.offline : copy.failed}
          </StatusLine>
        ) : null}
        <Button isDisabled={!canContinue} onPress={() => void onContinue()}>
          {working ? copy.creatingKeys : copy.continue}
        </Button>
      </View>
    </View>
  )
}

function HandleStatus({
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
            {check.reason === 'reserved' ? copy.reserved : copy.taken}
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
  icon: 'alert-circle-outline' | 'checkmark-circle-outline' | 'cloud-offline-outline'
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
