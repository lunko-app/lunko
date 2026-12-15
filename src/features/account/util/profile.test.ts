import { describe, expect, it } from '@jest/globals'

import { cleanDisplayName, parseProfile } from './profile'

describe('account profile', () => {
  it('reads a saved profile', () => {
    const saved = JSON.stringify({ displayName: 'Аня К.', handle: 'anna_k', language: 'uk', v: 1 })

    expect(parseProfile(saved)).toEqual({ displayName: 'Аня К.', handle: 'anna_k', language: 'uk' })
  })

  it('keeps a handle claimed before the newer rules, so its owner stays signed in', () => {
    for (const handle of ['1anna', '_anna', 'an__na', 'anna_']) {
      const saved = JSON.stringify({ displayName: 'Аня', handle, language: 'uk', v: 1 })

      expect(parseProfile(saved)?.handle).toBe(handle)
    }
  })

  it('treats a damaged or foreign profile as no profile, so sign-in starts again', () => {
    expect(parseProfile(null)).toBeNull()
    expect(parseProfile('not json')).toBeNull()
    expect(parseProfile(JSON.stringify({ handle: 'Анна', language: 'uk' }))).toBeNull()
    expect(parseProfile(JSON.stringify({ handle: 'anna_k', language: 'xx' }))).toBeNull()
  })

  it('keeps a display name in any language, tidy and short, and falls back to the handle', () => {
    expect(cleanDisplayName('  Аня   Ковальчук ', 'anna_k')).toBe('Аня Ковальчук')
    expect(cleanDisplayName('   ', 'anna_k')).toBe('anna_k')
    expect(cleanDisplayName('x'.repeat(60), 'anna_k')).toHaveLength(40)
    // A right-to-left override or a hidden mark would turn the name around or hide letters in it.
    expect(cleanDisplayName('Аня\u202Eanna\u200B', 'anna_k')).toBe('Аняanna')
    expect(cleanDisplayName('\u2066\u200F', 'anna_k')).toBe('anna_k')
    // The joiner inside an emoji stays, and a surrogate pair is never cut in half.
    expect(cleanDisplayName('Аня 👩\u200D💻', 'anna_k')).toBe('Аня 👩\u200D💻')
    expect(Array.from(cleanDisplayName('😀'.repeat(60), 'anna_k'))).toHaveLength(40)
  })
})
