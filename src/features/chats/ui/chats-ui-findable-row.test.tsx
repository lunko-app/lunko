import { afterAll, beforeAll, describe, expect, it, jest } from '@jest/globals'
import type { ReactElement, ReactNode } from 'react'
import type { StyleProp, ViewStyle } from 'react-native'

import { FIND_COPY } from '@/features/chats/find-copy'
import { ChatsUiFindableRow } from '@/features/chats/ui/chats-ui-findable-row'
import { copyIn } from '@/i18n/language'

// Menu's «Findable by handle» also stands on the screen of a return by the recovery key, before the account is
// saved: there Menu's language is not set yet, so the row speaks the language the sign-in speaks.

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
      if (value === undefined || typeof value === 'function' || typeof value === 'object') continue
      written[key] = String(value)
    }
    const flat = typeof style === 'function' ? style({ pressed: false }) : style
    if (flat) written['data-style'] = JSON.stringify(StyleSheet.flatten(flat))
    return createElement(name, written, children)
  }
}

jest.mock('react-native', () => {
  const native = jest.requireActual<typeof import('react-native')>('react-native')
  const hosts = new Map<PropertyKey, unknown>(
    ['ActivityIndicator', 'Pressable', 'Text', 'View'].map((name) => [name, mockHost(name)]),
  )
  return new Proxy(native, { get: (target, key) => (hosts.has(key) ? hosts.get(key) : Reflect.get(target, key)) })
})
jest.mock('@/ui/icon', () => ({ Icon: mockHost('Icon') }))
jest.mock('@/ui/controls', () => ({ Toggle: mockHost('Toggle') }))
jest.mock('@/ui/row', () => ({
  Row: ({ title, titleAccessory, trailing }: { title: string; titleAccessory?: ReactNode; trailing?: ReactNode }) => {
    const { createElement } = jest.requireActual<typeof import('react')>('react')
    return createElement('row', null, title, titleAccessory, trailing)
  },
}))
jest.mock('@/ui/sheet', () => ({
  // The (i)'s sheet speaks the language it is given, else Menu's (sheet-language.test.tsx).
  InfoButton: ({ language }: { language?: string }) => {
    const { createElement } = jest.requireActual<typeof import('react')>('react')
    return createElement('info', { 'data-language': language ?? 'the language of Menu' })
  },
}))
jest.mock('react-native-mmkv', () => ({ createMMKV: () => ({ getString: () => undefined, set: () => undefined }) }))
jest.mock('uniwind', () => ({ Uniwind: { setTheme: () => undefined } }))
jest.mock('@/features/account/data-access/account-store', () => ({ useReaderLanguage: () => 'en' }))
jest.mock('@/features/chats/data-access/findable', () => ({
  $findable: { get: () => ({ asked: true, busy: false, failed: false, on: false }) },
  readFindable: async () => undefined,
  setFindable: async () => undefined,
}))
jest.mock('@nanostores/react', () => ({ useStore: (store: { get: () => unknown }) => store.get() }))

const { renderToStaticMarkup } = jest.requireActual<{ renderToStaticMarkup: (element: ReactElement) => string }>(
  'react-dom/server',
)
const DOM_ONLY = /React does not recognize the|for a non-boolean attribute|is using incorrect casing|is unrecognized/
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

function drawn(element: ReactElement): string {
  return renderToStaticMarkup(element).replace(/<!-- -->/g, '')
}

describe('the findable switch speaks the language of its screen', () => {
  it('in Menu: the language set there', () => {
    const markup = drawn(<ChatsUiFindableRow />)
    expect(markup).toContain(FIND_COPY.en.menuRow)
    expect(markup).toContain('data-language="the language of Menu"')
  })

  it('on the return screen in Ukrainian: Ukrainian, though Menu’s language is not set yet', () => {
    const markup = drawn(<ChatsUiFindableRow language="uk" />)
    expect(markup).toContain(FIND_COPY.uk.menuRow)
    expect(markup).not.toContain(FIND_COPY.en.menuRow)
    expect(markup).toContain('data-language="uk"')
  })

  it('in a language of the catalog: its words, not English', () => {
    const german = copyIn(FIND_COPY, 'de').menuRow
    expect(german).not.toBe(FIND_COPY.en.menuRow)
    expect(drawn(<ChatsUiFindableRow language="de" />)).toContain(german)
  })
})
