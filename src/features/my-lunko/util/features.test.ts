import { describe, expect, it } from '@jest/globals'

import { ALL_ON, currentMode, effectiveStartTab, MODES, parseFeatures, swapVisible } from './features'

describe('My LUNKO features', () => {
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

  it('recognises a ready mode only when every switch matches', () => {
    expect(currentMode({ ...MODES.messenger })).toBe('messenger')
    expect(currentMode({ ...MODES.market })).toBe('market')
    expect(currentMode({ ...MODES.friends, lens: true })).toBeNull()
  })

  it('reads the mode from the switches, not from the start tab', () => {
    expect(currentMode(ALL_ON)).toBe('market')
    expect(currentMode({ ...MODES.messenger, startTab: 'lunko' })).toBe('messenger')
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
})
