import { afterAll, beforeAll, beforeEach, describe, expect, it, jest } from '@jest/globals'
import type { ReactElement, ReactNode } from 'react'

import { onboardingCopy } from '@/features/onboarding/onboarding-copy'
import { OnboardingFeature } from '@/features/onboarding/onboarding-feature'

// The language picked on the first screen of sign-in is kept the moment it is picked. When the app is closed
// later in sign-in (on «Your account is back», before «Continue»), the next run reads only what the phone kept:
// these tests draw sign-in, pick a language, drop that drawing as a closed app drops it, and draw sign-in again.

function mockHost(name: string) {
  const { createElement } = jest.requireActual<typeof import('react')>('react')
  return function Host({
    children,
    style: _style,
    ...props
  }: { children?: ReactNode; style?: unknown } & Record<string, unknown>) {
    const written: Record<string, string> = {}
    for (const [key, value] of Object.entries(props)) {
      if (value === undefined || typeof value === 'function') continue
      written[key] = typeof value === 'object' ? JSON.stringify(value) : String(value)
    }
    return createElement(name, written, children)
  }
}

/** What the language list was last drawn with. */
const mockList: { onSelect?: (code: string) => void; selected?: string } = {}

// The values the screen's state is set to: a static drawing never draws again, so the switch of the screen to a
// new pick shows here.
jest.mock('react', () => {
  const react = jest.requireActual<typeof import('react')>('react')
  const set: unknown[] = []
  return {
    ...react,
    set,
    useState: (initial: unknown) => {
      const [value, setValue] = react.useState(initial)
      return [
        value,
        (next: unknown) => {
          set.push(next)
          setValue(next)
        },
      ]
    },
  }
})
jest.mock('react-native', () => {
  const native = jest.requireActual<typeof import('react-native')>('react-native')
  const hosts = new Map<PropertyKey, unknown>(
    ['ActivityIndicator', 'Pressable', 'ScrollView', 'Text', 'TextInput', 'View'].map((name) => [name, mockHost(name)]),
  )
  return new Proxy(native, { get: (target, key) => (hosts.has(key) ? hosts.get(key) : Reflect.get(target, key)) })
})
// The phone's disk: what the stores hold, by store and key. Stores open while modules load, before this file's
// own lines run, so the disk lives in the mock; it outlives a drawing, as files outlive a run.
jest.mock('react-native-mmkv', () => {
  const disk = new Map<string, string>()
  return {
    createMMKV: ({ id }: { id: string }) => ({
      clearAll: () => {
        for (const key of [...disk.keys()]) if (key.startsWith(`${id}/`)) disk.delete(key)
      },
      getString: (key: string) => disk.get(`${id}/${key}`),
      remove: (key: string) => disk.delete(`${id}/${key}`),
      set: (key: string, value: string) => disk.set(`${id}/${key}`, String(value)),
    }),
    disk,
  }
})
jest.mock('@/features/account/ui/account-ui-language-list', () => ({
  AccountUiLanguageList: ({ onSelect, selected }: { onSelect(code: string): void; selected: string }) => {
    mockList.onSelect = onSelect
    mockList.selected = selected
    return null
  },
}))
jest.mock('@/features/chats/util/reader-language', () => ({
  ...jest.requireActual<object>('@/features/chats/util/reader-language'),
  PHONE_READER_LANGUAGE: 'en',
}))
jest.mock('@/ui/icon', () => ({ Icon: mockHost('Icon') }))
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ bottom: 0, left: 0, right: 0, top: 0 }),
}))
jest.mock('nanostores', () => ({ atom: (value: unknown) => ({ get: () => value, set: () => undefined }) }))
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
// A wipe of the phone (an account deletion) runs while the welcome screen already shows.
jest.mock('@/features/account/data-access/wipe-guard', () => {
  const guard = { on: false }
  return {
    ...jest.requireActual<object>('@/features/account/data-access/wipe-guard'),
    guard,
    isWiping: () => guard.on,
    onWipeGuard: () => () => undefined,
  }
})
jest.mock('@/features/account/data-access/account-store', () => ({ saveAccount: async () => undefined }))
jest.mock('@/features/account/data-access/device-key', () => ({ peekDeviceKey: async () => null }))
jest.mock('@/features/account/data-access/recovery-key', () => ({
  readRecoveryCode: async () => null,
  restoreAccount: async () => ({ status: 'bad_code' }),
}))
jest.mock('@/adapters/screen-shield', () => ({ useShieldedScreen: () => undefined }))
jest.mock('@/features/account/data-access/wipe-phone', () => ({
  hasUnfinishedWipe: () => false,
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
const stateSetTo = () => jest.requireMock<{ set: unknown[] }>('react').set

const wipeGuard = () => jest.requireMock<{ guard: { on: boolean } }>('@/features/account/data-access/wipe-guard').guard

beforeEach(() => {
  jest.requireMock<{ disk: Map<string, string> }>('react-native-mmkv').disk.clear()
  stateSetTo().length = 0
  wipeGuard().on = false
})

/** Draws sign-in as a new run of the app would: nothing but the phone's disk carries over. */
function drawSignIn(element: ReactElement = <OnboardingFeature />): string[] {
  delete mockList.onSelect
  const markup = renderToStaticMarkup(element).replace(/<!-- -->/g, '')
  return [...markup.matchAll(/>([^<]+)</g)].map((match) => match[1])
}

function pick(code: string) {
  if (!mockList.onSelect) throw new Error('the language list was not drawn')
  mockList.onSelect(code)
}

describe('the language picked at sign-in', () => {
  it('is the language of the next run when the app is closed before «Continue»', () => {
    expect(drawSignIn()).toContain(onboardingCopy('en').greeting)
    pick('uk')

    // The app is closed here: the drawing is dropped, «Continue» never pressed.
    const words = drawSignIn()

    expect(mockList.selected).toBe('uk')
    expect(words).toContain(onboardingCopy('uk').greeting)
    expect(words).not.toContain(onboardingCopy('en').greeting)
  })

  it('switches the screen to the pick at once', () => {
    drawSignIn()
    pick('uk')

    expect(stateSetTo()).toContain('uk')
  })

  it('a later pick replaces an earlier one', () => {
    drawSignIn()
    pick('uk')
    drawSignIn()
    pick('de')

    expect(drawSignIn()).toContain(onboardingCopy('de').greeting)
    expect(mockList.selected).toBe('de')
  })

  it('after an account deletion the welcome screen speaks the phone’s language, not the deleted account’s pick', () => {
    drawSignIn()
    pick('uk')

    // The deletion wipes the phone; the welcome screen shows at once, before the wipe reaches the stores.
    wipeGuard().on = true
    const words = drawSignIn()

    expect(words).toContain(onboardingCopy('en').greeting)
    expect(mockList.selected).toBe('en')
  })

  it('without a pick the phone’s language comes first, as before', () => {
    expect(drawSignIn()).toContain(onboardingCopy('en').greeting)
    expect(mockList.selected).toBe('en')
  })

  it('the developer-mode preview speaks the language it is opened with, whatever was picked at sign-in', () => {
    drawSignIn()
    pick('uk')

    expect(drawSignIn(<OnboardingFeature initialLanguage="de" />)).toContain(onboardingCopy('de').greeting)
    expect(mockList.selected).toBe('de')
  })

  it('a pick in the developer-mode preview is never kept for the real sign-in', () => {
    drawSignIn(<OnboardingFeature initialLanguage="de" />)
    pick('uk')

    expect(drawSignIn()).toContain(onboardingCopy('en').greeting)
    expect(mockList.selected).toBe('en')
  })
})
