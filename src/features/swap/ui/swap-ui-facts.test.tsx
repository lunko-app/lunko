import { describe, expect, it, jest } from '@jest/globals'
import type { ReactElement, ReactNode } from 'react'

import { SWAP_COPY } from '@/features/swap/swap-copy'
import { swapFacts } from '@/features/swap/util/swap-facts'

import { SwapUiFacts } from './swap-ui-facts'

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
jest.mock('react-native-reanimated', () => ({
  __esModule: true,
  default: { View: mockHost('View') },
  FadeIn: { duration: () => ({}) },
}))
jest.mock('@/features/pay/ui/pay-ui-parts', () => {
  const { createElement } = jest.requireActual<typeof import('react')>('react')
  return {
    PayUiFacts: ({ rows }: { rows: { label: string; value: string }[] }) =>
      createElement(
        'Well',
        {},
        rows.map((row) => createElement('Text', { key: row.label }, `${row.label}: ${row.value}`)),
      ),
  }
})
jest.mock('@/ui/icon', () => ({ Icon: mockHost('Icon') }))
jest.mock('@/ui/sheet', () => ({ InfoButton: mockHost('InfoButton') }))
jest.mock('@/ui/text', () => ({ Txt: mockHost('Text') }))
jest.mock('@/ui/look', () => ({
  motion: { duration: { fast: 120 } },
  space: [0, 4, 8, 12, 16, 20, 24, 32],
  usePalette: () => ({ text2: '#888', text3: '#999' }),
}))

const { renderToStaticMarkup } = jest.requireActual<{ renderToStaticMarkup: (element: ReactElement) => string }>(
  'react-dom/server',
)

const copy = SWAP_COPY.uk
const facts = swapFacts({
  atLeast: '0,05526 USDC',
  copy,
  fee: '0,000007076 SOL',
  impact: '<0,01 %',
  newAccountFee: null,
  route: 'Meteora',
  slippage: '0,2 %',
})

function render(openAtFirst: boolean, stockSteps: string | null = null) {
  return renderToStaticMarkup(
    <SwapUiFacts
      details={facts.details}
      detailsLabel={copy.details}
      openAtFirst={openAtFirst}
      publicLine={`${copy.publicLine}.`}
      publicShort={copy.publicShort}
      shown={facts.shown}
      stockSteps={stockSteps}
    />,
  )
}

describe('the swap facts on the screen', () => {
  it('shows the fee, the one "public" line and "Details", with everything else folded', () => {
    const markup = render(false, copy.stockSteps)
    expect(markup).toContain(copy.factFee)
    expect(markup).toContain('0,000007076 SOL')
    expect(markup).toContain(copy.publicShort)
    expect(markup).toContain(`>${copy.details}<`)
    expect(markup).toContain('accessibilityRole="button"')
    for (const hidden of [copy.factAtLeast, copy.factSlippage, copy.factImpact, copy.factNetwork, copy.publicLine]) {
      expect(markup).not.toContain(hidden)
    }
    expect(markup).not.toContain(copy.stockSteps)
  })

  it('opens by itself when the order asks for a look, with the full sentence said once', () => {
    const markup = render(true, copy.stockSteps)
    for (const shown of [copy.factAtLeast, copy.factSlippage, copy.factImpact, copy.factNetwork, copy.stockSteps]) {
      expect(markup).toContain(shown)
    }
    expect(markup.split(copy.publicLine)).toHaveLength(2)
    // The fee is said once: on the screen, never again in the details.
    expect(markup.split(`${copy.factFee}<`)).toHaveLength(2)
  })
})
