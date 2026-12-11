import { afterAll, beforeAll, describe, expect, it, jest } from '@jest/globals'
import type { ReactElement, ReactNode } from 'react'
import type { StyleProp, ViewStyle } from 'react-native'

import {
  EdgeBusyError,
  EdgeError,
  EdgeUnreachableError,
  type HandleReason,
} from '@/features/account/data-access/edge-account'
import type { HandleProblem } from '@/features/account/util/handle'
import { onboardingCopy, type OnboardingCopy } from '@/features/onboarding/onboarding-copy'
import {
  type Check,
  fieldCheckOf,
  HandleStatus,
  stopOf,
  type Submit,
  SubmitStatus,
} from '@/features/onboarding/onboarding-feature'

// What the sign-in screen says for each answer Lunko Edge gives about a handle: plain words in the
// person's language, never Edge's code (B-09). react-dom renders the status lines, and these tests
// read that markup.

// React Native's views as tags with every prop written out in full, as in the Veil's test.
function mockHost(name: string) {
  const { createElement } = jest.requireActual<typeof import('react')>('react')
  const { StyleSheet } = jest.requireActual<typeof import('react-native')>('react-native')
  return function Host({
    children,
    style,
    ...props
  }: { children?: ReactNode; style?: StyleProp<ViewStyle> } & Record<string, unknown>) {
    const written: Record<string, string> = {}
    for (const [key, value] of Object.entries(props)) {
      if (value === undefined || typeof value === 'function') continue
      written[key] = typeof value === 'object' ? JSON.stringify(value) : String(value)
    }
    if (style) written['data-style'] = JSON.stringify(StyleSheet.flatten(style))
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
// The look's saved choice, the account, the device key and the keyboard live in stores and native modules jest cannot
// load; the palette and the tokens stay real.
jest.mock('nanostores', () => ({ atom: (value: unknown) => ({ get: () => value, set: () => undefined }) }))
jest.mock('react-native-mmkv', () => ({ createMMKV: () => ({ getString: () => undefined, set: () => undefined }) }))
jest.mock('uniwind', () => ({ Uniwind: { setTheme: () => undefined } }))
jest.mock('@/ui/sheet', () => ({ InfoButton: () => null }))
// The press and the motion as they stand before the first touch; the animation library itself needs a phone.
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
// The invite that waits for sign-in (T-212) is not what these tests read: no invite waits.
jest.mock('@nanostores/react', () => ({ useStore: (store: { get: () => unknown }) => store.get() }))
jest.mock('@/features/chats/data-access/pending-invite', () => ({ $pendingInvite: { get: () => null } }))
jest.mock('@/features/wallet/data-access/use-wallet-challenge-signer', () => ({
  useWalletChallengeSigner: () => async () => ({
    address: '',
    signature: new Uint8Array(),
    signedMessage: new Uint8Array(),
  }),
}))

// react-dom ships no types here; only its markup matters.
const { renderToStaticMarkup } = jest.requireActual<{ renderToStaticMarkup: (element: ReactElement) => string }>(
  'react-dom/server',
)

// react-dom warns about React Native's props on tags it does not know; those say nothing here.
const DOM_ONLY = /React does not recognize the|for a non-boolean attribute|is using incorrect casing/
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

/** Edge's words that must never reach the screen, in text or in what a screen reader hears. */
const CODES = [
  'invalid_handle',
  'look_alike',
  'held_for_skr',
  'skr_not_owner',
  'ERROR_WALLET_NOT_FOUND',
  'name_check',
  'rate_limited',
  'key_has_name',
  'double_underscore',
  'too_short',
  'too_long',
  'retry-after',
]
/** Technical words that must not be in the text either. */
const TECHNICAL = /\b(400|403|409|429|503|HTTP|Edge|error|code)\b/i

/** The markup and the words a person sees in it. */
function drawn(element: ReactElement): { markup: string; words: string[] } {
  const markup = renderToStaticMarkup(element).replace(/<!-- -->/g, '')
  return { markup, words: [...markup.matchAll(/>([^<]+)</g)].map((match) => match[1]) }
}

function status(copy: OnboardingCopy, check: Check, problem: HandleProblem | null = null) {
  return drawn(<HandleStatus check={check} copy={copy} handle="anna" problem={problem} onPick={() => undefined} />)
}

function expectPlain({ markup, words }: { markup: string; words: string[] }) {
  for (const code of CODES) expect(markup).not.toContain(code)
  for (const word of words) expect(word).not.toMatch(TECHNICAL)
}

const REASONS: HandleReason[] = ['taken', 'reserved', 'look_alike', 'held_for_skr']
const RULES: HandleProblem[] = ['characters', 'too_short', 'too_long', 'start', 'double_underscore', 'end']

describe.each(['en', 'uk'])('the handle status in %s', (language) => {
  const copy = onboardingCopy(language)

  it.each(REASONS)('says why a handle is not free in plain words: %s', (reason) => {
    const drawing = status(copy, { reason, status: 'unavailable', variants: ['anna_42'] })

    expect(drawing.words).toEqual([copy.unavailable[reason], copy.freeVariants, '@anna_42'])
    expectPlain(drawing)
  })

  it('gives every reason its own words', () => {
    expect(new Set(REASONS.map((reason) => copy.unavailable[reason])).size).toBe(REASONS.length)
  })

  it('offers no variants when none is free', () => {
    expect(status(copy, { reason: 'look_alike', status: 'unavailable', variants: [] }).words).toEqual([
      copy.unavailable.look_alike,
    ])
  })

  it.each(RULES)('names the rule Edge refuses a handle for: %s', (rule) => {
    const drawing = status(copy, { rule, status: 'invalid' })

    expect(drawing.words).toEqual([copy.problems[rule]])
    expectPlain(drawing)
  })

  it('says a handle cannot be used when Edge names a rule this version does not know', () => {
    const drawing = status(copy, { rule: null, status: 'invalid' })

    expect(drawing.words).toEqual([copy.invalid])
    expectPlain(drawing)
  })

  it('asks to try again in a minute when Edge cannot check names now, with a clock, not an alarm', () => {
    const drawing = status(copy, { status: 'later' })

    expect(drawing.words).toEqual([copy.later])
    expect(drawing.markup).toContain('name="clock"')
    expect(drawing.markup).not.toContain('warning-circle')
    expectPlain(drawing)
  })

  it('keeps "try again in a minute" apart from no internet and from a failure', () => {
    expect(status(copy, { status: 'offline' }).words).toEqual([copy.offline])
    expect(status(copy, { status: 'failed' }).words).toEqual([copy.failed])
    expect(new Set([copy.later, copy.offline, copy.failed]).size).toBe(3)
  })

  it('shows the rule a typed handle breaks before Edge is asked', () => {
    expect(status(copy, { status: 'idle' }, 'start').words).toEqual([copy.problems.start])
    expect(status(copy, { status: 'idle' }, 'end').words).toEqual([copy.problems.end])
  })
})

describe.each(['en', 'uk'])('the claim status above the button in %s', (language) => {
  const copy = onboardingCopy(language)
  const submitted = (submit: Submit) => drawn(<SubmitStatus copy={copy} submit={submit} />)

  it('asks to try again in a minute when Edge cannot check the name now', () => {
    const drawing = submitted({ status: 'later' })

    expect(drawing.words).toEqual([copy.later])
    expect(drawing.markup).toContain('name="clock"')
    expectPlain(drawing)
  })

  it('says no internet, or something went wrong, in their own words', () => {
    expect(submitted({ status: 'offline' }).words).toEqual([copy.offline])
    expect(submitted({ status: 'failed' }).words).toEqual([copy.failed])
  })

  it('says nothing before a claim and while it runs', () => {
    expect(submitted({ status: 'idle' }).markup).toBe('')
    expect(submitted({ status: 'working' }).markup).toBe('')
    expect(submitted({ status: 'claiming_skr' }).markup).toBe('')
  })

  it('explains .skr wallet mismatches, closed wallets, and missing wallets in plain words', () => {
    const notOwner = submitted({ handle: 'halyna', status: 'skr_not_owner' })
    const cancelled = submitted({ status: 'skr_cancelled' })
    const noWallet = submitted({ status: 'skr_no_wallet' })

    expect(notOwner.words).toEqual([copy.skrNotOwner('halyna')])
    expect(cancelled.words).toEqual([copy.skrCancelled])
    expect(noWallet.words).toEqual([copy.skrNoWallet])
    expectPlain(notOwner)
    expectPlain(cancelled)
    expectPlain(noWallet)
  })
})

describe('what a failed check or claim tells the person', () => {
  it('reads "try again later" from Edge as "try again in a minute"', () => {
    expect(stopOf(new EdgeBusyError(503, 'name_check_unavailable', 60))).toBe('later')
    expect(stopOf(new EdgeBusyError(429, 'rate_limited', 12))).toBe('later')
  })

  it('reads no answer as no internet, and any other refusal as a failure', () => {
    expect(stopOf(new EdgeUnreachableError())).toBe('offline')
    expect(stopOf(new EdgeError(500, 'internal'))).toBe('failed')
    expect(stopOf(new Error('unexpected'))).toBe('failed')
  })
})

describe('one line for one stop', () => {
  it('says a stop once, by the button, when the claim stops the way the live check did', () => {
    for (const status of ['later', 'offline', 'failed'] as const) {
      expect(fieldCheckOf({ status }, { status })).toEqual({ status: 'idle' })
    }
  })

  it('keeps the field’s line when the claim says something else, or nothing yet', () => {
    const held: Check = { reason: 'held_for_skr', status: 'unavailable', variants: [] }
    expect(fieldCheckOf({ status: 'later' }, { status: 'idle' })).toEqual({ status: 'later' })
    expect(fieldCheckOf({ status: 'later' }, { status: 'working' })).toEqual({ status: 'later' })
    expect(fieldCheckOf({ status: 'free' }, { status: 'later' })).toEqual({ status: 'free' })
    expect(fieldCheckOf(held, { status: 'failed' })).toBe(held)
  })
})

describe('the words for handles', () => {
  it('follow the glossary: @ім’я and .skr-ім’я, never a nickname, a login or a domain', () => {
    const uk = Object.values(onboardingCopy('uk').unavailable).join(' ')
    const en = Object.values(onboardingCopy('en').unavailable).join(' ')

    expect(onboardingCopy('uk').unavailable.held_for_skr).toContain('.skr-імені')
    expect(onboardingCopy('en').unavailable.held_for_skr).toContain('.skr name')
    expect(uk).not.toMatch(/нік|логін|юзернейм|адрес|домен/i)
    expect(en).not.toMatch(/nickname|login|username|address|domain/i)
  })
})
