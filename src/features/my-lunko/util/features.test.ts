import { describe, expect, it } from '@jest/globals'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import {
  ALL_ON,
  chatsInMenuWithCounter,
  currentMode,
  defaultLunkoPosition,
  effectiveBarTabs,
  effectiveStartTab,
  marketVisible,
  MODE_DEFINITIONS,
  MODE_NAMES,
  MODES,
  parseFeatures,
  swapVisible,
} from './features'

describe('My LUNKO features & declarative ready modes (Seam 8)', () => {
  it('turns everything on at first launch, money too', () => {
    expect(parseFeatures(undefined)).toEqual(ALL_ON)
    expect(parseFeatures('not json')).toEqual(ALL_ON)
  })

  it('keeps a saved choice and fills what is missing with on', () => {
    const features = parseFeatures(JSON.stringify({ money: false, startTab: 'lunko', v: 1 }))
    expect(features.money).toBe(false)
    expect(features.lens).toBe(true)
    expect(features.startTab).toBe('lunko')
  })

  it('recognises all four ready modes only when every switch matches', () => {
    expect(MODE_NAMES).toEqual(['messenger', 'friends', 'market', 'wallet'])
    expect(currentMode({ ...MODES.messenger })).toBe('messenger')
    expect(currentMode({ ...MODES.friends })).toBe('friends')
    expect(currentMode({ ...MODES.market })).toBe('market')
    expect(currentMode({ ...MODES.wallet })).toBe('wallet')
    expect(currentMode({ ...MODES.friends, lens: true })).toBeNull()
  })

  it('reads the mode from the switches, not from the start tab', () => {
    expect(currentMode(ALL_ON)).toBe('market')
    expect(currentMode({ ...MODES.messenger, startTab: 'lunko' })).toBe('messenger')
    expect(currentMode({ ...MODES.wallet, startTab: 'chats' })).toBe('wallet')
  })

  it('hides Market and the asset pages without Money or Lens, Market and Living Cards', () => {
    expect(marketVisible(ALL_ON)).toBe(true)
    expect(marketVisible({ ...ALL_ON, lens: false })).toBe(false)
    expect(marketVisible({ ...ALL_ON, money: false })).toBe(false)
    expect(marketVisible({ ...ALL_ON, swap: false })).toBe(true)
  })

  it('hides swap without money and falls back to Chats for a hidden start tab', () => {
    expect(swapVisible({ ...ALL_ON, money: false })).toBe(false)
    expect(effectiveStartTab({ ...ALL_ON, money: false, startTab: 'money' })).toBe('chats')
    expect(effectiveStartTab({ ...ALL_ON, startTab: 'money' })).toBe('money')
  })

  it('never switches off the core: no mode has a key for chats or calls', () => {
    for (const mode of Object.values(MODES)) {
      expect(Object.keys(mode).sort()).toEqual(['helper', 'lens', 'money', 'startTab', 'swap', 'translate'])
    }
  })

  it('drives Wallet only and all modes from MODE_DEFINITIONS without per-mode branching', () => {
    expect(MODE_DEFINITIONS.wallet).toMatchObject({
      barTabs: ['money', 'lunko', 'menu'],
      chatsInMenuWithCounter: true,
      defaultLunkoPosition: 'quiet',
      startTab: 'money',
    })
    expect(effectiveBarTabs(MODES.wallet)).toEqual(['money', 'lunko', 'menu'])
    expect(chatsInMenuWithCounter(MODES.wallet)).toBe(true)
    expect(defaultLunkoPosition(MODES.wallet)).toBe('quiet')

    expect(effectiveBarTabs(MODES.market)).toEqual(['chats', 'money', 'lunko', 'menu'])
    expect(chatsInMenuWithCounter(MODES.market)).toBe(false)
    expect(defaultLunkoPosition(MODES.market)).toBe('around')

    expect(effectiveBarTabs(MODES.messenger)).toEqual(['chats', 'menu'])
    expect(defaultLunkoPosition(MODES.messenger)).toBe('off')

    // Pure data table invariant: functions in features.ts contain zero switch statements or mode-name conditionals
    const source = readFileSync(join(__dirname, 'features.ts'), 'utf8')
    expect(source).not.toMatch(/\bswitch\s*\(/)
    expect(source).not.toMatch(/===\s*['"](?:messenger|friends|market|wallet)['"]/)
  })
})
