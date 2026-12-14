import { afterAll, beforeAll, describe, expect, it, jest } from '@jest/globals'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ReactElement, ReactNode } from 'react'
import type { StyleProp, ViewStyle } from 'react-native'

import { AccountUiLanguageList } from '@/features/account/ui/account-ui-language-list'
import { signInLanguages } from '@/features/chats/util/reader-language'
import { $firstScreenShown } from '@/features/core/data-access/first-screen'
import { paletteFor, THEME_NAMES } from '@/ui/look'

// Sign-in is the first thing a person sees, so it wears the Veil like every other screen: the tokens, the
// canvas and its light, the theme's accent on the main button and on the chosen language. Never the raw colours of a
// styling library and never a stock button of another kit.

const SOURCE = readFileSync(join(__dirname, 'onboarding-feature.tsx'), 'utf8')

describe('sign-in wears the look of LUNKO', () => {
  it('takes no raw colour of a styling library and no stock button', () => {
    expect(SOURCE).not.toMatch(/\bsky-/)
    expect(SOURCE).not.toMatch(/\bbg-(black|white)\b/)
    expect(SOURCE).not.toMatch(/\bneutral-\d/)
    expect(SOURCE).not.toMatch(/className=|contentContainerClassName=/)
    expect(SOURCE).not.toMatch(/from 'heroui-native/)
    expect(SOURCE).not.toMatch(/from '@expo\/vector-icons/)
    expect(SOURCE).not.toMatch(/#[0-9A-Fa-f]{6}\b/)
  })

  it('stands on the Veil with the main button and the icons of the app', () => {
    expect(SOURCE).toMatch(/import \{[^}]*\bScreen\b[^}]*\} from '@\/ui\/surface'/)
    expect(SOURCE).toMatch(/import \{[^}]*\bButton\b[^}]*\} from '@\/ui\/button'/)
    expect(SOURCE).toMatch(/import \{[^}]*\bIcon\b[^}]*\} from '@\/ui\/icon'/)
    expect(SOURCE).toContain('<AccountUiLanguageList')
  })
})

// React Native's views as tags with every prop written out in full.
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
  const hosts = new Map<PropertyKey, unknown>(['Pressable', 'Text', 'View'].map((name) => [name, mockHost(name)]))
  return new Proxy(native, { get: (target, key) => (hosts.has(key) ? hosts.get(key) : Reflect.get(target, key)) })
})
jest.mock('@/ui/icon', () => ({ Icon: mockHost('Icon') }))
// One theme as the person chose it: Twilight and the first theme colour that is not the default one.
jest.mock('@/ui/look', () => {
  const look = jest.requireActual<typeof import('@/ui/look')>('@/ui/look')
  return { ...look, usePalette: () => look.paletteFor('twilight', look.THEME_NAMES[1]) }
})
jest.mock('@nanostores/react', () => ({ useStore: (store: { get: () => unknown }) => store.get() }))
jest.mock('nanostores', () => ({
  atom: (initial: unknown) => {
    let value = initial
    return {
      get: () => value,
      set: (next: unknown) => {
        value = next
      },
    }
  },
}))
jest.mock('react-native-mmkv', () => ({ createMMKV: () => ({ getString: () => undefined, set: () => undefined }) }))
jest.mock('uniwind', () => ({ Uniwind: { setTheme: () => undefined } }))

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

/** Each language row: whether it is checked, its background and whether it carries the check. */
function rowsOf(selected: string, firstDrawn?: number) {
  const markup = renderToStaticMarkup(
    <AccountUiLanguageList firstDrawn={firstDrawn} onSelect={() => undefined} selected={selected} />,
  )
  return [...markup.matchAll(/<Pressable([^>]*)>(.*?)<\/Pressable>/g)].map(([, attributes, inside]) => ({
    background: (JSON.parse(/data-style="([^"]*)"/.exec(attributes)?.[1].replace(/&quot;/g, '"') ?? '{}') as ViewStyle)
      .backgroundColor,
    checked: attributes.includes('&quot;checked&quot;:true'),
    hasCheck: inside.includes('name="check"'),
    text: [...inside.matchAll(/>([^<]+)</g)].map((match) => match[1]),
  }))
}

describe('the language list', () => {
  const palette = paletteFor('twilight', THEME_NAMES[1])

  it('marks the chosen language with the theme’s accent and a check, and only that one', () => {
    const rows = rowsOf('uk')
    const chosen = rows.filter((row) => row.checked)

    expect(rows).toHaveLength(signInLanguages().length)
    expect(chosen).toHaveLength(1)
    expect(chosen[0].text[0]).toBe('Українська')
    expect(chosen[0].background).toBe(palette.accentTint)
    expect(chosen[0].hasCheck).toBe(true)
    for (const row of rows.filter((each) => !each.checked)) {
      expect(row.background).toBe(palette.surface)
      expect(row.hasCheck).toBe(false)
    }
  })

  it('draws the rows of the first screen first at a cold start, and every row once that screen is shown', () => {
    expect(rowsOf('uk', 10)).toHaveLength(10)
    $firstScreenShown.set(true)
    try {
      expect(rowsOf('uk', 10)).toHaveLength(signInLanguages().length)
    } finally {
      $firstScreenShown.set(false)
    }
  })

  it('names each language in its own words with the English name beside it', () => {
    const german = rowsOf('uk').find((row) => row.text[0] === 'Deutsch')

    expect(german?.text).toEqual(['Deutsch', 'German'])
  })
})
