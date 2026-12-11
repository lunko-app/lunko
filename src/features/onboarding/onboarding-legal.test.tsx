import { afterAll, beforeAll, describe, expect, it, jest } from '@jest/globals'
import type { ReactElement, ReactNode } from 'react'
import type { StyleProp, ViewStyle } from 'react-native'

import { onboardingCopy } from '@/features/onboarding/onboarding-copy'
import { OnboardingFeature, OnboardingLegalLinks } from '@/features/onboarding/onboarding-feature'
import { UI_LANGUAGES } from '@/i18n/languages'
import { legalPath, legalUrl } from '@/i18n/legal-urls'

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
jest.mock('@/ui/sheet', () => ({ InfoButton: () => null }))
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

describe('pre-use Terms of Use and Privacy Policy links (14 languages)', () => {
  it('resolves English to /terms/ and /privacy/ and every other UI language to /<lang>/terms/ and /<lang>/privacy/', () => {
    expect(legalPath('terms', 'en')).toBe('/terms/')
    expect(legalPath('privacy', 'en')).toBe('/privacy/')
    expect(legalUrl('terms', 'en', 'https://lunko.app')).toBe('https://lunko.app/terms/')
    expect(legalUrl('privacy', 'en', 'https://lunko.app')).toBe('https://lunko.app/privacy/')

    for (const lang of UI_LANGUAGES) {
      if (lang === 'en') continue
      expect(legalUrl('terms', lang, 'https://lunko.app')).toBe(`https://lunko.app/${lang}/terms/`)
      expect(legalUrl('privacy', lang, 'https://lunko.app')).toBe(`https://lunko.app/${lang}/privacy/`)
    }

    // Unsupported reader languages fall back cleanly to English.
    expect(legalUrl('terms', 'ja', 'https://lunko.app')).toBe('https://lunko.app/terms/')
  })

  it.each(UI_LANGUAGES)('renders accessible Terms and Privacy links before account creation in %s', (lang) => {
    const copy = onboardingCopy(lang)
    const markup = renderToStaticMarkup(<OnboardingLegalLinks copy={copy} language={lang} />)

    expect(markup).toContain(copy.termsLink)
    expect(markup).toContain(copy.privacyLink)
    expect((markup.match(/accessibilityRole="link"/g) ?? []).length).toBe(2)

    const firstScreen = renderToStaticMarkup(<OnboardingFeature initialLanguage={lang} />)
    expect(firstScreen).toContain(copy.termsLink)
    expect(firstScreen).toContain(copy.privacyLink)
  })
})
