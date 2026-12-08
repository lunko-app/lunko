import { afterAll, beforeAll, describe, expect, it, jest } from '@jest/globals'
import type { ReactElement, ReactNode } from 'react'
import type { StyleProp, ViewStyle } from 'react-native'

import { KIT_COPY } from '@/ui/kit-copy'
import { VeilAmount } from '@/ui/veil-amount'

// The Veil's promise (P-11 (12)): until the person taps the amount, nothing the app draws or keeps in
// its view tree carries it — not its digits, not its length. react-dom renders the amount the way it
// first comes on the screen, veiled, and these tests read that markup.

// React Native's views as tags with every prop written out in full. On its own, react-dom prints an
// object prop (a list of styles, an accessibility value) as "[object Object]" and hides what is in it.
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
    // react-dom takes only a plain object as style; the whole flattened list goes under its own name.
    if (style) written['data-style'] = JSON.stringify(StyleSheet.flatten(style))
    return createElement(name, written, children)
  }
}

jest.mock('react-native', () => {
  const native = jest.requireActual<typeof import('react-native')>('react-native')
  const hosts = new Map<PropertyKey, unknown>([
    ['Pressable', mockHost('Pressable')],
    ['Text', mockHost('Text')],
    ['View', mockHost('View')],
  ])
  return new Proxy(native, { get: (target, key) => (hosts.has(key) ? hosts.get(key) : Reflect.get(target, key)) })
})
jest.mock('expo-router', () => ({ useFocusEffect: () => undefined }))
jest.mock('@/i18n/language', () => ({ useCopy: (copy: { en: unknown }) => copy.en }))
// The look's saved choice lives in stores jest cannot load; the palette and the tokens stay real.
jest.mock('@nanostores/react', () => ({ useStore: (store: { get: () => unknown }) => store.get() }))
jest.mock('nanostores', () => ({ atom: (value: unknown) => ({ get: () => value, set: () => undefined }) }))
jest.mock('react-native-mmkv', () => ({ createMMKV: () => ({ getString: () => undefined, set: () => undefined }) }))
jest.mock('uniwind', () => ({ Uniwind: { setTheme: () => undefined } }))
// The motion as it stands before the first tap; the animation library itself needs a phone.
jest.mock('react-native-reanimated', () => {
  const transition = {
    damping: () => transition,
    mass: () => transition,
    springify: () => transition,
    stiffness: () => transition,
  }
  return {
    __esModule: true,
    default: { View: mockHost('View') },
    LinearTransition: transition,
    useAnimatedStyle: (style: () => object) => style(),
    useSharedValue: (value: number) => ({ value }),
    withTiming: (value: number) => value,
  }
})

// react-dom ships no types here; only its markup matters.
const { renderToStaticMarkup } = jest.requireActual<{ renderToStaticMarkup: (element: ReactElement) => string }>(
  'react-dom/server',
)

// react-dom draws React Native's views as tags it does not know and warns about their props. Those
// warnings say nothing about the Veil, so they stay out of the log; any other error still shows.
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

const AMOUNTS = ['0 SOL', '2,9262 SOL', '1 234 567,9013 SOL', '< 0,0001 SOL', '−0,5 SOL', '$1 234.56']

function veiled(text: string): string {
  return renderToStaticMarkup(<VeilAmount text={text} />)
}

describe('an amount under the Veil', () => {
  it('keeps no trace of the amount in what it draws', () => {
    for (const text of AMOUNTS) {
      const markup = veiled(text)
      expect(markup).not.toContain(text)
      for (const digits of text.match(/\d{3,}/g) ?? []) expect(markup).not.toContain(digits)
    }
  })

  it('draws no words but the placeholder', () => {
    const words = [...veiled('2,9262 SOL').matchAll(/>([^<]+)</g)].map((match) => match[1])
    expect(words).toHaveLength(9)
    expect(new Set(words)).toEqual(new Set(['8 888.88']))
  })

  it('looks the same whatever the amount, so its width gives nothing away', () => {
    const faces = AMOUNTS.map(veiled)
    for (const face of faces) expect(face).toBe(faces[0])
  })

  it('says it is hidden and offers to show it', () => {
    const markup = veiled('2,9262 SOL')
    expect(markup).toContain(KIT_COPY.en.hidden)
    expect(markup).toContain(KIT_COPY.en.reveal)
  })
})
