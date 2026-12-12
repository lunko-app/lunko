import { afterAll, beforeAll, describe, expect, it, jest } from '@jest/globals'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ReactElement, ReactNode } from 'react'
import type { StyleProp, ViewStyle } from 'react-native'

import {
  cancelMultiApproval,
  createMultiApprovalRequest,
  executeMultiApproval,
  recordMultiApprovalVote,
} from '@/core/multi-approval'
import { paletteFor, THEME_NAMES } from '@/ui/look'
import { MULTI_APPROVAL_COPY, MultiApprovalCard, multiApprovalStageVisual } from '@/ui/multi-approval-card'

function mockHost(name: string) {
  const { createElement } = jest.requireActual<typeof import('react')>('react')
  const { StyleSheet } = jest.requireActual<typeof import('react-native')>('react-native')
  return function Host({
    children,
    style,
    ...props
  }: { children?: ReactNode; style?: StyleProp<ViewStyle> } & Record<string, unknown>) {
    const written: Record<string, unknown> = {}
    for (const [key, value] of Object.entries(props)) {
      if (value === undefined || typeof value === 'function') continue
      written[key] =
        typeof value === 'boolean' ? value : typeof value === 'object' ? JSON.stringify(value) : String(value)
    }
    if (style) written['data-style'] = JSON.stringify(StyleSheet.flatten(style))
    return createElement(name, written, children)
  }
}

jest.mock('react-native', () => {
  const native = jest.requireActual<typeof import('react-native')>('react-native')
  const hosts = new Map<PropertyKey, unknown>([
    ['ActivityIndicator', mockHost('ActivityIndicator')],
    ['Modal', mockHost('Modal')],
    ['Pressable', mockHost('Pressable')],
    ['Text', mockHost('Text')],
    ['View', mockHost('View')],
  ])
  return new Proxy(native, { get: (target, key) => (hosts.has(key) ? hosts.get(key) : Reflect.get(target, key)) })
})
jest.mock('@/i18n/language', () => ({ useCopy: (copy: { en: unknown }) => copy.en }))
jest.mock('@nanostores/react', () => ({ useStore: (store: { get: () => unknown }) => store.get() }))
jest.mock('nanostores', () => ({ atom: (value: unknown) => ({ get: () => value, set: () => undefined }) }))
jest.mock('react-native-mmkv', () => ({ createMMKV: () => ({ getString: () => undefined, set: () => undefined }) }))
jest.mock('uniwind', () => ({ Uniwind: { setTheme: () => undefined } }))
jest.mock('react-native-reanimated', () => ({
  __esModule: true,
  default: {
    View: mockHost('View'),
    createAnimatedComponent: (component: unknown) => component,
  },
  useAnimatedStyle: (style: () => object) => style(),
  useSharedValue: (value: number) => ({ set: () => undefined, value }),
  withSpring: (value: number) => value,
}))

const { renderToStaticMarkup } = jest.requireActual<{ renderToStaticMarkup: (element: ReactElement) => string }>(
  'react-dom/server',
)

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

describe('Seam (4) — MultiApprovalCard UI with no technical text', () => {
  const t0 = 1_797_000_000_000

  it('renders plain human copy across Vault, Family and Team lifecycles with tabular numerals', () => {
    let state = createMultiApprovalRequest({
      eligibleApproverIds: ['k1', 'k2', 'k3'],
      id: 'req-1',
      initialApproverIds: ['k1'],
      nowMs: t0,
      scope: 'vault',
      threshold: 2,
      timeLockSeconds: 3600,
    })

    const collectingHtml = renderToStaticMarkup(
      <MultiApprovalCard
        amountText="250 USDC"
        copy={MULTI_APPROVAL_COPY.uk}
        fiatEstimateText="≈ ₴10 400 · станом на 14:02"
        networkFeeText="0,000005 SOL"
        nowMs={t0}
        onCancel={() => undefined}
        onConfirm={() => undefined}
        recipientHandle="@olena_ua"
        recipientName="Олена"
        state={state}
      />,
    )
    expect(collectingHtml).toContain('Сейф')
    expect(collectingHtml).toContain('250 USDC')
    expect(collectingHtml).toContain('Олена')
    expect(collectingHtml).toContain('@olena_ua')
    expect(collectingHtml).toContain('Підтверджено 1 із 2')
    expect(collectingHtml).toContain('Підтвердити')
    expect(collectingHtml).toContain('tabular-nums')

    state = recordMultiApprovalVote(state, 'k2', t0 + 1000)
    const timelockHtml = renderToStaticMarkup(
      <MultiApprovalCard
        amountText="250 USDC"
        copy={MULTI_APPROVAL_COPY.en}
        nowMs={t0 + 601_000}
        onCancel={() => undefined}
        onExecute={() => undefined}
        recipientName="Olena"
        state={state}
      />,
    )
    expect(timelockHtml).toContain('Vault')
    expect(timelockHtml).toContain('Waiting · 50m 00s')

    const executed = executeMultiApproval(state, t0 + 3_601_000)
    const executedHtml = renderToStaticMarkup(
      <MultiApprovalCard amountText="250 USDC" copy={MULTI_APPROVAL_COPY.uk} recipientName="Олена" state={executed} />,
    )
    expect(executedHtml).toContain('Виконано')

    let cancelled = cancelMultiApproval(state, 'k1', t0 + 2000)
    cancelled = cancelMultiApproval(cancelled, 'k3', t0 + 3000)
    const cancelledHtml = renderToStaticMarkup(
      <MultiApprovalCard amountText="250 USDC" copy={MULTI_APPROVAL_COPY.en} recipientName="Olena" state={cancelled} />,
    )
    expect(cancelledHtml).toContain('Cancelled')
  })

  it('keeps money and state colours identical across all 8 user themes and contains zero hex or technical words', () => {
    for (const base of ['daylight', 'twilight'] as const) {
      const reference = paletteFor(base, 'violet')
      for (const theme of THEME_NAMES) {
        const current = paletteFor(base, theme)
        expect(current.money).toBe(reference.money)
        expect(current.onMoney).toBe(reference.onMoney)
        for (const stage of ['requested', 'collecting', 'timelock', 'ready', 'executed', 'cancelled'] as const) {
          expect(multiApprovalStageVisual(current, stage)).toEqual(multiApprovalStageVisual(reference, stage))
        }
      }
    }

    const source = readFileSync(join(__dirname, 'multi-approval-card.tsx'), 'utf8')
    expect(source).not.toMatch(/#[0-9a-fA-F]{3,8}\b/)
    expect(source).not.toMatch(/\brgba?\s*\(/)
    expect(source).not.toMatch(/\b(?:devnet|RPC|PDA|multisig|Squads)\b/i)
  })
})
