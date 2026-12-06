import { describe, expect, it } from '@jest/globals'

import { cleanDisplayName, parseProfile } from './profile'

describe('account profile', () => {
  it('reads a saved profile', () => {
    const saved = JSON.stringify({ displayName: 'Аня К.', handle: 'anna_k', language: 'uk', v: 1 })

    expect(parseProfile(saved)).toEqual({ displayName: 'Аня К.', handle: 'anna_k', language: 'uk' })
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
  })
})
