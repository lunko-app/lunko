import { describe, expect, it } from '@jest/globals'
import { readFileSync } from 'fs'
import { join } from 'path'

// Where Practice money shows (S-15, F-10): the switch in Money and in the Menu, the mark on every money
// screen, and the one-tap switch under each line a person cannot get past on this money. These tests
// read the screens' source: they prove each screen puts the piece in its tree, not how it looks; the
// look is checked on the device.

const SRC = join(__dirname, '..', '..')

function source(path: string): string {
  return readFileSync(join(SRC, path), 'utf8')
}

describe('practice money on the screens', () => {
  it.each(['features/wallet/money-feature-home.tsx', 'features/settings/settings-feature-entry.tsx'])(
    '%s has the Practice money switch',
    (path) => {
      expect(source(path)).toContain('<ClusterUiPracticeSwitch />')
    },
  )

  it.each([
    'features/wallet/money-feature-home.tsx',
    'features/wallet/wallet-feature-activity.tsx',
    'features/swap/swap-feature-screen.tsx',
  ])('%s marks practice money beside its title', (path) => {
    expect(source(path)).toContain('<ClusterUiPracticeTag />')
  })

  it.each([
    'features/pay/ui/pay-ui-send-sheet.tsx',
    'features/pay/ui/pay-ui-verified-request.tsx',
    'features/pay/ui/pay-ui-receipt.tsx',
    'features/chats/ui/chat-ui-payment-request.tsx',
    'features/chats/ui/chat-ui-receipt.tsx',
  ])('%s names practice money on its amount, check or receipt', (path) => {
    expect(source(path)).toMatch(/copy\.practice(Short)?\b/)
  })

  it.each([
    ['features/chats/ui/chat-ui-payment-request.tsx', 'copy.practiceOnly', '<ClusterUiPracticeFix to="practice" />'],
    ['features/chats/ui/chat-ui-receipt.tsx', 'copy.switchToPractice', '<ClusterUiPracticeFix to="practice" />'],
    [
      'features/pay/ui/pay-ui-verified-request.tsx',
      'copy.wrongNetworkPractice',
      "<ClusterUiPracticeFix to={practice ? 'practice' : 'real'} />",
    ],
    [
      'features/pay/ui/pay-ui-verified-request.tsx',
      'copy.wrongNetworkReal',
      "<ClusterUiPracticeFix to={practice ? 'practice' : 'real'} />",
    ],
    ['features/swap/swap-feature-screen.tsx', 'copy.practice', '<ClusterUiPracticeFix to="real" />'],
  ])('%s puts the one-tap switch right under %s', (path, line, fix) => {
    const text = source(path)
    const at = text.indexOf(line)
    expect(at).toBeGreaterThan(-1)
    // The switch follows within the same few lines, not somewhere else on the screen.
    const next = text.indexOf(fix, at)
    expect(next).toBeGreaterThan(at)
    expect(text.slice(at, next).split('\n').length).toBeLessThanOrEqual(3)
  })

  it('the practice vault puts the one-tap switch under its line on real money, above its own button', () => {
    const text = source('../modules/practice-vault/ui/practice-vault-screen.tsx')
    const line = text.indexOf('{shownProblem}')
    const fix = text.indexOf('{practice ? null : <ClusterUiPracticeFix to="practice" />}')
    expect(line).toBeGreaterThan(-1)
    expect(fix).toBeGreaterThan(line)
    expect(fix).toBeLessThan(text.indexOf('<Button', line))
  })
})
