import { afterEach, describe, expect, it } from '@jest/globals'
import type { ConfigContext, ExpoConfig } from 'expo/config'

import appConfig from '../app.config'

const base = { config: { android: {}, name: 'base', slug: 'base' } } as unknown as ConfigContext
const saved = { ...process.env }

describe('app.config', () => {
  afterEach(() => {
    process.env = { ...saved }
  })

  it('builds the development app id with our https site as the identity by default', () => {
    delete process.env.LUNKO_IDENTITY_URI
    delete process.env.LUNKO_ANDROID_PACKAGE
    const config: ExpoConfig = appConfig(base)

    expect(config.android?.package).toBe('app.lunko.dev')
    expect(config.extra?.identityUri).toBe('https://lunko.app')
  })

  it('keeps only the origin of the identity uri', () => {
    process.env.LUNKO_IDENTITY_URI = 'https://id.example.org/some/path'

    expect(appConfig(base).extra?.identityUri).toBe('https://id.example.org')
  })

  it('refuses an identity uri that is not https', () => {
    process.env.LUNKO_IDENTITY_URI = 'http://id.example.org'

    expect(() => appConfig(base)).toThrow(/https/)
  })
})
