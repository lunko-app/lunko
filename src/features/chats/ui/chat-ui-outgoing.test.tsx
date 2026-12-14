import { describe, expect, it, jest } from '@jest/globals'
import type { ReactElement, ReactNode } from 'react'

import { CHATS_COPY } from '@/features/chats/chats-copy'

import { ChatUiOutgoing } from './chat-ui-outgoing'

function mockHost(name: string) {
  const { createElement } = jest.requireActual<typeof import('react')>('react')
  return function Host({ children, ...props }: { children?: ReactNode } & Record<string, unknown>) {
    const written: Record<string, string> = {}
    for (const [key, value] of Object.entries(props)) {
      if (value === undefined || typeof value === 'function' || typeof value === 'object') continue
      written[key] = String(value)
    }
    return createElement(name, written, children)
  }
}

jest.mock('react-native', () => {
  const native = jest.requireActual<typeof import('react-native')>('react-native')
  const hosts = new Map<PropertyKey, unknown>(['Pressable', 'Text', 'View'].map((name) => [name, mockHost(name)]))
  return new Proxy(native, { get: (target, key) => (hosts.has(key) ? hosts.get(key) : Reflect.get(target, key)) })
})
jest.mock('@/ui/icon', () => ({ Icon: mockHost('Icon') }))
jest.mock('@/ui/text', () => ({ Txt: mockHost('Text') }))
jest.mock('@/ui/look', () => ({
  space: [0, 4, 8, 12, 16, 20, 24, 32],
  usePalette: () => ({ mood: { caution: { text: '#a40' } } }),
}))
jest.mock('@/i18n/language', () => ({ useCopy: (copy: Record<string, unknown>) => copy.uk }))

const { renderToStaticMarkup } = jest.requireActual<{ renderToStaticMarkup: (element: ReactElement) => string }>(
  'react-dom/server',
)

const copy = CHATS_COPY.uk
const count = (markup: string, word: string) => markup.split(`>${word}<`).length - 1

describe('a message of mine that did not go out', () => {
  it.each([true, false])('offers one "Try again" and one "Delete", and nothing else (card: %s)', (card) => {
    const markup = renderToStaticMarkup(
      <ChatUiOutgoing card={card} delivery="failed" onDelete={() => undefined} onRetry={() => undefined}>
        <></>
      </ChatUiOutgoing>,
    )
    expect(count(markup, copy.notSent)).toBe(1)
    expect(count(markup, copy.tryAgain)).toBe(1)
    expect(count(markup, copy.delete)).toBe(1)
    expect((markup.match(/accessibilityRole="button"/g) ?? []).length).toBe(2)
  })

  it('offers only "Try again" while it cannot be cancelled (it is being handed to the server)', () => {
    const markup = renderToStaticMarkup(
      <ChatUiOutgoing card={false} delivery="failed" onDelete={undefined} onRetry={() => undefined}>
        <></>
      </ChatUiOutgoing>,
    )
    expect(count(markup, copy.notSent)).toBe(1)
    expect(count(markup, copy.tryAgain)).toBe(1)
    expect(markup).not.toContain(copy.delete)
    expect((markup.match(/accessibilityRole="button"/g) ?? []).length).toBe(1)
  })

  it('offers neither while it is on its way', () => {
    const markup = renderToStaticMarkup(
      <ChatUiOutgoing card delivery="sending" onDelete={() => undefined} onRetry={() => undefined}>
        <></>
      </ChatUiOutgoing>,
    )
    expect(markup).not.toContain(copy.tryAgain)
    expect(markup).not.toContain(copy.delete)
  })
})
