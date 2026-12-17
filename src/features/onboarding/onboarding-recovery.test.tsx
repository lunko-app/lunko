import { afterAll, beforeAll, describe, expect, it, jest } from '@jest/globals'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ReactElement, ReactNode } from 'react'
import type { StyleProp, ViewStyle } from 'react-native'

import { RECOVERY_COPY } from '@/features/account/recovery-copy'
import { onboardingCopy } from '@/features/onboarding/onboarding-copy'
import { OnboardingFeature, stopOf } from '@/features/onboarding/onboarding-feature'
import { LinkStep } from '@/features/onboarding/onboarding-link'
import { RECOVERY_KEY_COPY } from '@/features/account/recovery-key-copy'
import {
  DeviceKeyStep,
  RecoveryKeyStep,
  recoveryCopy,
  recoveryKeyCopy,
  restoreLine,
  type RestoreSubmit,
  RestoreStep,
} from '@/features/onboarding/onboarding-recovery'
import { UI_LANGUAGES } from '@/i18n/language'

// The recovery screens of sign-in: what each answer of a restore says, in every language the
// sign-in speaks, and how the screens stand before the first touch. react-dom renders them, and
// these tests read that markup.

function mockHost(name: string) {
  const { createElement } = jest.requireActual<typeof import('react')>('react')
  const { StyleSheet } = jest.requireActual<typeof import('react-native')>('react-native')
  return function Host({
    children,
    style,
    ...props
  }: {
    children?: ReactNode
    style?: StyleProp<ViewStyle> | ((state: { pressed: boolean }) => StyleProp<ViewStyle>)
  } & Record<string, unknown>) {
    const written: Record<string, string> = {}
    for (const [key, value] of Object.entries(props)) {
      if (value === undefined || typeof value === 'function') continue
      written[key] = typeof value === 'object' ? JSON.stringify(value) : String(value)
    }
    const flat = typeof style === 'function' ? style({ pressed: false }) : style
    if (flat) written['data-style'] = JSON.stringify(StyleSheet.flatten(flat))
    return createElement(name, written, children)
  }
}

jest.mock('react-native', () => {
  const native = jest.requireActual<typeof import('react-native')>('react-native')
  const hosts = new Map<PropertyKey, unknown>(
    ['ActivityIndicator', 'Pressable', 'ScrollView', 'Text', 'TextInput', 'View'].map((name) => [name, mockHost(name)]),
  )
  return new Proxy(native, { get: (target, key) => (hosts.has(key) ? hosts.get(key) : Reflect.get(target, key)) })
})
jest.mock('@/ui/icon', () => ({ Icon: mockHost('Icon') }))
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ bottom: 0, left: 0, right: 0, top: 0 }),
}))
jest.mock('nanostores', () => ({ atom: (value: unknown) => ({ get: () => value, set: () => undefined }) }))
jest.mock('react-native-mmkv', () => ({ createMMKV: () => ({ getString: () => undefined, set: () => undefined }) }))
jest.mock('uniwind', () => ({ Uniwind: { setTheme: () => undefined } }))
/** The language each drawn (i) was given: its sheet's own words speak it (sheet-language.test.tsx). */
const mockInfoLanguages: (string | undefined)[] = []
jest.mock('@/ui/sheet', () => ({
  InfoButton: ({ body, language }: { body?: string; language?: string }) => {
    mockInfoLanguages.push(language)
    return body ?? null
  },
}))
jest.mock('react-native-reanimated', () => ({
  __esModule: true,
  default: { createAnimatedComponent: (component: unknown) => component, View: mockHost('View') },
  useAnimatedStyle: (style: () => object) => style(),
  useSharedValue: (value: number) => ({ set: () => undefined, value }),
  withSpring: (value: number) => value,
  withTiming: (value: number) => value,
}))
jest.mock('@/features/account/data-access/account-store', () => ({ saveAccount: async () => undefined }))
jest.mock('@/features/account/data-access/device-key', () => ({ loadDeviceKey: async () => null }))
jest.mock('@/features/account/data-access/recovery-key', () => ({
  readRecoveryCode: async () => null,
  restoreAccount: async () => ({ status: 'bad_code' }),
}))
jest.mock('@/adapters/screen-shield', () => ({ useShieldedScreen: () => undefined }))
let mockLeftover = false
jest.mock('@/features/account/data-access/wipe-phone', () => ({
  hasUnfinishedWipe: () => mockLeftover,
  resumeWipe: async () => undefined,
}))
jest.mock('@/features/chats/data-access/use-keyboard-overlap', () => ({
  useKeyboardOverlap: () => ({ onLayout: undefined, overlap: 0, ref: undefined }),
}))
jest.mock('@/core/config', () => ({ EDGE_URL: 'http://edge.test' }))
jest.mock('@nanostores/react', () => ({ useStore: (store: { get: () => unknown }) => store.get() }))
jest.mock('@/features/chats/data-access/pending-invite', () => ({ $pendingInvite: { get: () => null } }))
jest.mock('@/features/wallet/data-access/use-wallet-challenge-signer', () => ({
  useWalletChallengeSigner: () => async () => ({
    address: '',
    signature: new Uint8Array(),
    signedMessage: new Uint8Array(),
  }),
}))

const { renderToStaticMarkup } = jest.requireActual<{ renderToStaticMarkup: (element: ReactElement) => string }>(
  'react-dom/server',
)
const DOM_ONLY =
  /React does not recognize the|for a non-boolean attribute|for the boolean attribute|is using incorrect casing|is unrecognized/
const logError = console.error
beforeAll(() => {
  jest.spyOn(console, 'error').mockImplementation((message?: unknown, ...rest: unknown[]) => {
    if (typeof message === 'string' && DOM_ONLY.test(message)) return
    logError(message, ...rest)
  })
})
afterAll(() => {
  jest.restoreAllMocks()
})

function drawn(element: ReactElement): { markup: string; words: string[] } {
  const markup = renderToStaticMarkup(element).replace(/<!-- -->/g, '')
  return { markup, words: [...markup.matchAll(/>([^<]+)</g)].map((match) => match[1]) }
}

/** Codes and technical words that must never reach these screens. */
const TECHNICAL =
  /\b(bad_code|no_account|wrong_key|phone_has_name|key_has_name|already_yours|checksum|base32|seed|SHA|HTTP|Edge|code|40\d|50\d)\b/i
/** What the recovery key is never called on screen: it is not a wallet's secret phrase or a password. */
const NOT_A_WALLET_PHRASE =
  /seed phrase|secret phrase|recovery phrase|mnemonic|24 words|12 words|сід|секретн\w* фраз|мнемон|пароль від/i

const FAILURES: RestoreSubmit[] = [
  { status: 'bad_code' },
  { status: 'no_account' },
  { status: 'wrong_key' },
  { handle: 'olena_k', status: 'phone_has_name' },
  { status: 'offline' },
  { status: 'later' },
  { status: 'failed' },
  { status: 'moved' },
  { status: 'handle_for_old' },
  { status: 'handle_needed' },
  { status: 'not_held' },
  { status: 'key_no_account' },
]

describe('what a restore that did not go through says', () => {
  for (const language of UI_LANGUAGES) {
    it(`${language}: a plain line for every answer, the name where it matters`, () => {
      const copy = recoveryCopy(language)
      const lines = FAILURES.map((submit) => restoreLine(copy, submit, 'olena', recoveryKeyCopy(language)))
      for (const line of lines) {
        expect(line).toBeTruthy()
        expect(line).not.toMatch(TECHNICAL)
        expect(line).not.toMatch(NOT_A_WALLET_PHRASE)
      }
      expect(new Set(lines).size).toBe(lines.length)
      expect(lines[1]).toContain('@olena')
      expect(lines[2]).toContain('@olena')
      expect(lines[3]).toContain('@olena_k')
    })
  }

  it('says nothing while idle or working', () => {
    const copy = recoveryCopy('en')
    expect(restoreLine(copy, { status: 'idle' }, 'olena')).toBeNull()
    expect(restoreLine(copy, { status: 'working' }, 'olena')).toBeNull()
  })

  it('reads Edge’s stops as no internet, try later or something else', () => {
    expect(stopOf(new Error('x'))).toBe('failed')
  })
})

describe('the recovery screens before the first touch', () => {
  it('the recovery key step first asks Lunko Edge which key the account gets, showing no code meanwhile', () => {
    const { markup, words } = drawn(<RecoveryKeyStep account={{ displayName: '', handle: 'olena' }} language="en" />)
    expect(markup).toContain('<ActivityIndicator')
    expect(words).not.toContain(RECOVERY_KEY_COPY.en.written)
    expect(words).not.toContain(RECOVERY_COPY.en.saved)
  })

  it('the code of the device key (Edge without recovery keys) waits for the key, and Continue for «I’ve saved the key»', () => {
    const { markup, words } = drawn(<DeviceKeyStep account={{ displayName: '', handle: 'olena' }} language="en" />)
    const copy = RECOVERY_COPY.en
    expect(words).toEqual(expect.arrayContaining([copy.keyTitle, copy.keyLead('olena'), copy.saved, copy.continue]))
    expect(markup).toContain('<ActivityIndicator')
    // The switch is off and cannot be turned on before the key is on screen; Continue is off.
    expect(markup).toMatch(/accessibilityRole="switch" aria-checked="false"/)
    expect(markup).toMatch(/accessibilityState="\{&quot;busy&quot;:false,&quot;disabled&quot;:true\}"/)
    for (const word of words) expect(word).not.toMatch(NOT_A_WALLET_PHRASE)
  })

  it('the restore screen asks for the key first, the @name only once a key needs it, with Restore off until then', () => {
    const { markup, words } = drawn(
      <RestoreStep copy={onboardingCopy('uk')} language="uk" onBack={() => undefined} stopOf={stopOf} />,
    )
    const copy = RECOVERY_COPY.uk
    const keyCopy = RECOVERY_KEY_COPY.uk
    expect(words).toEqual(
      expect.arrayContaining([
        copy.restoreTitle,
        keyCopy.restoreLead,
        copy.restoreInfo,
        keyCopy.codeLabel,
        keyCopy.codeHint,
        copy.restore,
      ]),
    )
    expect(markup.match(/<TextInput/g)).toHaveLength(1)
    expect(markup).toContain('autoComplete="password"')
    expect(markup).not.toContain('autoComplete="username"')
    expect(markup).toMatch(/accessibilityState="\{&quot;busy&quot;:false,&quot;disabled&quot;:true\}"/)
    for (const word of words) {
      expect(word).not.toMatch(TECHNICAL)
      expect(word).not.toMatch(NOT_A_WALLET_PHRASE)
    }
  })

  it('the first screen of sign-in offers «I already have an account» under the main button', () => {
    for (const language of ['en', 'uk', 'de'] as const) {
      const { words } = drawn(<OnboardingFeature initialLanguage={language} />)
      const next = words.indexOf(onboardingCopy(language).next)
      const restore = words.indexOf(recoveryCopy(language).haveAccount)
      expect(next).toBeGreaterThan(-1)
      expect(restore).toBeGreaterThan(next)
    }
  })

  it('says when part of a wipe of this phone is left, with a button to wipe again, and only then', () => {
    for (const language of ['en', 'uk', 'de'] as const) {
      const copy = onboardingCopy(language)
      mockLeftover = true
      const left = drawn(<OnboardingFeature initialLanguage={language} />).words
      expect(left).toContain(copy.leftoverWipe)
      expect(left).toContain(copy.wipeAgain)
      expect(left.indexOf(copy.leftoverWipe)).toBeLessThan(left.indexOf(copy.next))
      mockLeftover = false
      const clean = drawn(<OnboardingFeature initialLanguage={language} />).words
      expect(clean).not.toContain(copy.leftoverWipe)
      expect(clean).not.toContain(copy.wipeAgain)
    }
  })
})

describe('every (i) on sign-in speaks the language picked there, not the phone’s', () => {
  it('German picked: each (i) the first screens draw is given «de»', () => {
    const screens: ReactElement[] = [
      <OnboardingFeature initialLanguage="de" key="first" />,
      <DeviceKeyStep account={{ displayName: '', handle: 'olena' }} key="device" language="de" />,
      <RestoreStep copy={onboardingCopy('de')} key="restore" language="de" onBack={() => undefined} stopOf={stopOf} />,
      <LinkStep
        backLabel="Zurück"
        key="link"
        language="de"
        onBack={() => undefined}
        onLinked={async () => undefined}
        stopOf={stopOf}
      />,
    ]
    for (const screen of screens) {
      mockInfoLanguages.length = 0
      drawn(screen)
      expect(mockInfoLanguages.length).toBeGreaterThan(0)
      expect(mockInfoLanguages).toEqual(mockInfoLanguages.map(() => 'de'))
    }
  })

  it('the (i) of the later steps, which a first drawing does not reach, are given the screen’s language too', () => {
    const files = [
      'onboarding-feature.tsx',
      'onboarding-recovery.tsx',
      'onboarding-link.tsx',
      '../chats/ui/chats-ui-findable-row.tsx',
      '../account/account-feature-recovery-setup.tsx',
    ]
    let seen = 0
    for (const file of files) {
      const source = readFileSync(join(__dirname, file), 'utf8')
      for (const [info] of source.matchAll(/<InfoButton\b[\s\S]*?\/>/g)) {
        seen += 1
        expect(`${file}: ${info}`).toContain('language={language}')
      }
    }
    expect(seen).toBe(11)
  })
})
