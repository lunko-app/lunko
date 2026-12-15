import { describe, expect, it } from '@jest/globals'
import { readFileSync } from 'fs'
import { join } from 'path'

// Where Practice money shows: the switch in Money and in the Menu, the mark on every money
// screen, and the one-tap switch wherever a person cannot go on with this money. These tests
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
    'features/chats/ui/chat-ui-payment-request.tsx',
    'features/chats/ui/chat-ui-receipt.tsx',
    'features/pay/ui/pay-ui-verified-request.tsx',
    'features/swap/swap-feature-screen.tsx',
  ])('%s puts the one-tap switch with no line above it: the card or the tag already names the money', (path) => {
    const text = source(path)
    const at = text.indexOf('<ClusterUiPracticeFix')
    expect(at).toBeGreaterThan(-1)
    // One fact once: the few lines before the switch hold no text of their own.
    const before = text.slice(0, at).split('\n').slice(-4).join('\n')
    expect(before).not.toMatch(/PayUiLine|<Txt|\{copy\./)
  })

  it.each([
    ['features/swap/swap-feature-screen.tsx', 'info={{ body: copy.practice, title: copy.title }}'],
    [
      'features/pay/ui/pay-ui-verified-request.tsx',
      'info={practice ? undefined : { body: copy.wrongNetworkReal, title: copy.verifiedRequest }}',
    ],
  ])('%s keeps why real money is needed under the (i) beside the switch', (path, info) => {
    expect(source(path)).toContain(info)
    expect(source('features/cluster/ui/cluster-ui-practice-switch.tsx')).toContain(
      '{reason ? <InfoButton body={reason.body} size={18} title={reason.title} /> : null}',
    )
  })

  it('an empty swap asks for nothing in words; "public" stands with the order\'s facts, the sentence once', () => {
    const text = source('features/swap/swap-feature-screen.tsx')
    expect(text).not.toContain('copy.enterAmount')
    expect(text).not.toContain('text={copy.publicLine}')
    // The facts come only with an order and carry both lines: the short one on the screen, the full sentence folded.
    expect(text).toContain('{order && from && to ? <Facts ')
    expect(text).toContain('publicLine={`${copy.publicLine}.`}')
    expect(text).toContain('publicShort={copy.publicShort}')
    const facts = source('features/swap/ui/swap-ui-facts.tsx')
    const folded = facts.indexOf('{open ? (')
    expect(facts.indexOf('{publicShort}')).toBeGreaterThan(-1)
    expect(facts.indexOf('{publicShort}')).toBeLessThan(folded)
    expect(facts.indexOf('{publicLine}')).toBeGreaterThan(folded)
    expect(facts.split('{publicLine}')).toHaveLength(2)
  })

  it.each(['features/chats/ui/chat-ui-payment-request.tsx', 'features/pay/ui/pay-ui-verified-request.tsx'])(
    '%s carries no bot tag: the chat header says it is a demo bot',
    (path) => {
      expect(source(path)).not.toContain('<BotPill')
      expect(source('features/chats/chats-feature-mia.tsx')).toContain('<BotPill />')
    },
  )

  it.each(['features/chats/ui/chat-ui-payment-request.tsx', 'features/pay/ui/pay-ui-verified-request.tsx'])(
    '%s names practice money once and keeps "no real value" under its (i)',
    (path) => {
      const text = source(path)
      expect(text).not.toMatch(/\{copy\.practice\}/)
      expect(text).toContain('copy.practiceValue')
    },
  )

  it('the practice vault puts the one-tap switch under its line on real money, above its own button', () => {
    const text = source('../modules/practice-vault/ui/practice-vault-screen.tsx')
    const line = text.indexOf('{shownProblem}')
    const fix = text.indexOf('{practice ? null : <ClusterUiPracticeFix to="practice" />}')
    expect(line).toBeGreaterThan(-1)
    expect(fix).toBeGreaterThan(line)
    expect(fix).toBeLessThan(text.indexOf('<Button', line))
  })
})
