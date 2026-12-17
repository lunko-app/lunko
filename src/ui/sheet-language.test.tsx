import { afterAll, beforeAll, describe, expect, it, jest } from '@jest/globals'
import type { ReactElement, ReactNode } from 'react'
import type { StyleProp, ViewStyle } from 'react-native'

import { InfoButton } from '@/ui/sheet'

// An (i) on a sign-in screen speaks the language picked there, not the app's: before the account is saved
// the app still speaks the phone's language. Its sheet has two words of its own: the hidden label of the
// shade behind it, which a screen reader reads as the way out, and the button that closes it.

function mockHost(name: string) {
  const { createElement } = jest.requireActual<typeof import('react')>('react')
  return function Host({
    children,
    ...props
  }: { children?: ReactNode; style?: StyleProp<ViewStyle> } & Record<string, unknown>) {
    const written: Record<string, string> = {}
    for (const [key, value] of Object.entries(props)) {
      if (key === 'style' || value === undefined || typeof value === 'function') continue
      written[key] = typeof value === 'object' ? JSON.stringify(value) : String(value)
    }
    return createElement(name, written, children)
  }
}

jest.mock('react-native', () => {
  const native = jest.requireActual<typeof import('react-native')>('react-native')
  const hosts = new Map<PropertyKey, unknown>([
    ['Modal', mockHost('Modal')],
    ['Pressable', mockHost('Pressable')],
    ['ScrollView', mockHost('ScrollView')],
    ['Text', mockHost('Text')],
    ['View', mockHost('View')],
  ])
  return new Proxy(native, { get: (target, key) => (hosts.has(key) ? hosts.get(key) : Reflect.get(target, key)) })
})
jest.mock('react-native-reanimated', () => {
  const value = { set: () => undefined, value: 0 }
  return {
    __esModule: true,
    default: { View: mockHost('AnimatedView') },
    Easing: { in: () => undefined, quad: undefined },
    useAnimatedStyle: () => ({}),
    useSharedValue: () => value,
    withSpring: () => 0,
    withTiming: () => 0,
  }
})
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ bottom: 0, left: 0, right: 0, top: 0 }),
}))
jest.mock('@/ui/button', () => ({ Button: mockHost('Button') }))
jest.mock('@/ui/icon', () => ({ Icon: mockHost('Icon') }))
jest.mock('@/ui/text', () => ({ Txt: mockHost('Txt') }))
jest.mock('@/core/open-external', () => ({ openExternal: () => undefined }))
// The app speaks English, the phone's language: no account has been saved yet.
jest.mock('@/features/account/data-access/account-store', () => ({ useReaderLanguage: () => 'en' }))
jest.mock('@nanostores/react', () => ({ useStore: (store: { get: () => unknown }) => store.get() }))
jest.mock('nanostores', () => ({ atom: (value: unknown) => ({ get: () => value, set: () => undefined }) }))
jest.mock('react-native-mmkv', () => ({ createMMKV: () => ({ getString: () => undefined, set: () => undefined }) }))
jest.mock('uniwind', () => ({ Uniwind: { setTheme: () => undefined } }))

const { renderToStaticMarkup } = jest.requireActual<{ renderToStaticMarkup: (element: ReactElement) => string }>(
  'react-dom/server',
)
const logError = console.error
/** react-dom's warnings about React Native's own props on a DOM tag: the markup is all these tests read. */
const DOM_ONLY =
  /React does not recognize|for a non-boolean attribute|for the boolean attribute|Unknown event handler|is using incorrect casing|Received `(true|false)`/
beforeAll(() => {
  jest.spyOn(console, 'error').mockImplementation((message?: unknown, ...rest: unknown[]) => {
    if (typeof message === 'string' && DOM_ONLY.test(message)) return
    logError(message, ...rest)
  })
})
afterAll(() => {
  jest.restoreAllMocks()
})

/** The sheet's hidden label for the shade behind it, and the text of its button. */
function sheetWords(element: ReactElement): { shade: string[]; button: string[] } {
  const markup = renderToStaticMarkup(element).replace(/<!-- -->/g, '')
  const shade = [...markup.matchAll(/<AnimatedView[^>]*><Pressable accessibilityLabel="([^"]*)"/g)].map(
    (match) => match[1],
  )
  const button = [...markup.matchAll(/<Button[^>]*>([^<]*)<\/Button>/g)].map((match) => match[1])
  return { button, shade }
}

describe('the (i) sheet on a screen with a language of its own', () => {
  it('German picked at sign-in on an English phone: the shade is «Schließen», not «Close»', () => {
    const { shade, button } = sheetWords(<InfoButton body="Text" language="de" title="Titel" />)
    expect(shade).toEqual(['Schließen'])
    expect(button).toEqual(['OK'])
  })

  it('Ukrainian: the shade «Закрити», the button «Зрозуміло»', () => {
    const { shade, button } = sheetWords(<InfoButton body="Текст" language="uk" title="Назва" />)
    expect(shade).toEqual(['Закрити'])
    expect(button).toEqual(['Зрозуміло'])
  })

  it('a button the screen names itself keeps its word; the shade still follows the language', () => {
    const { shade, button } = sheetWords(<InfoButton body="Texte" closeLabel="Compris" language="fr" title="Titre" />)
    expect(shade).toEqual(['Fermer'])
    expect(button).toEqual(['Compris'])
  })

  it('a language the app has no words for speaks English', () => {
    const { shade, button } = sheetWords(<InfoButton body="Text" language="ja" title="Title" />)
    expect(shade).toEqual(['Close'])
    expect(button).toEqual(['OK'])
  })

  it('without a language of its own the sheet speaks the app’s language, as everywhere after sign-in', () => {
    const { shade, button } = sheetWords(<InfoButton body="Text" title="Title" />)
    expect(shade).toEqual(['Close'])
    expect(button).toEqual(['OK'])
  })
})
