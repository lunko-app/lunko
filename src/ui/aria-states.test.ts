import { describe, expect, it } from '@jest/globals'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

// The computer's window (react-native-web) drops `accessibilityState`, so a chosen tab, chip or option said nothing
// to a screen reader there. The screens the computer shares with the phone mark the state with `aria-selected` and
// `aria-checked`, which the phone's Pressable reads the same way.

const SHARED = [
  'features/chats/ui/chat-ui-mini-chart.tsx',
  'features/market/ui/stock-as-money-card.tsx',
  'features/my-lunko/my-lunko-screen.tsx',
  'features/saved/ui/save-asset-sheet.tsx',
  'features/saved/ui/saved-workspace.tsx',
  'ui/controls.tsx',
]

describe('the chosen state on screens the computer shares', () => {
  it.each(SHARED)('%s marks it with aria props, never accessibilityState', (path) => {
    const source = readFileSync(join(__dirname, '..', path), 'utf8')
    expect(source).not.toMatch(/accessibilityState=\{\{[^}]*\b(selected|checked)\b/)
    expect(source).toMatch(/aria-(selected|checked)=\{/)
  })

  it('reads the same on the phone: Pressable maps the aria props into its accessibility state', () => {
    const pressable = readFileSync(
      join(
        __dirname,
        '..',
        '..',
        'node_modules',
        'react-native',
        'Libraries',
        'Components',
        'Pressable',
        'Pressable.js',
      ),
      'utf8',
    )
    expect(pressable).toContain('checked: ariaChecked ?? accessibilityState?.checked')
    expect(pressable).toContain('selected: ariaSelected ?? accessibilityState?.selected')
  })
})
