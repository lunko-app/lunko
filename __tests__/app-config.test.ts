import { afterEach, describe, expect, it } from '@jest/globals'
import type { ConfigContext, ExpoConfig } from 'expo/config'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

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

  it('carries one version: package.json says what the app says', () => {
    const root = join(__dirname, '..')
    const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as { name: string; version: string }
    const lock = JSON.parse(readFileSync(join(root, 'package-lock.json'), 'utf8')) as {
      name: string
      packages: Record<string, { name?: string; version?: string }>
      version: string
    }

    expect(pkg.name).toBe('lunko')
    expect(pkg.version).toBe(appConfig(base).version)
    expect([lock.name, lock.version]).toEqual([pkg.name, pkg.version])
    expect([lock.packages['']?.name, lock.packages['']?.version]).toEqual([pkg.name, pkg.version])
  })

  it('gives each store release a version code above the one before', () => {
    // The store refuses an update whose version code is not higher; 4 was 1.0.3, the last one published.
    const versionCode = appConfig(base).android?.versionCode
    expect(Number.isInteger(versionCode)).toBe(true)
    expect(versionCode).toBeGreaterThan(4)
  })

  it('keeps only the origin of the identity uri', () => {
    process.env.LUNKO_IDENTITY_URI = 'https://id.example.org/some/path'

    expect(appConfig(base).extra?.identityUri).toBe('https://id.example.org')
  })

  it('refuses an identity uri that is not https', () => {
    process.env.LUNKO_IDENTITY_URI = 'http://id.example.org'

    expect(() => appConfig(base)).toThrow(/https/)
  })

  it('points at our hosted servers and Mia, and names no test bot, by default', () => {
    delete process.env.LUNKO_EDGE_URL
    delete process.env.LUNKO_XMTP_URL
    delete process.env.LUNKO_MIA_INBOX
    delete process.env.LUNKO_XMTP_TEST_BOT
    const config = appConfig(base)

    expect(config.extra?.edgeUrl).toBe('https://lunko-edge.vercel.app')
    expect(config.extra?.xmtpUrl).toBe('https://lunko-xmtp.fly.dev')
    expect(config.extra?.miaInbox).toMatch(/^[0-9a-f]{64}$/)
    expect(config.extra?.xmtpTestBot).toBeUndefined()
  })

  it('takes local servers from the environment', () => {
    process.env.LUNKO_EDGE_URL = 'http://localhost:8787/'
    process.env.LUNKO_XMTP_URL = 'http://127.0.0.1:5050'
    process.env.LUNKO_MIA_INBOX = 'CD'.repeat(32)
    const config = appConfig(base)

    expect(config.extra?.edgeUrl).toBe('http://localhost:8787')
    expect(config.extra?.xmtpUrl).toBe('http://127.0.0.1:5050')
    expect(config.extra?.miaInbox).toBe('cd'.repeat(32))
  })

  it('accepts a test bot inbox id and refuses anything else', () => {
    process.env.LUNKO_XMTP_TEST_BOT = 'AB'.repeat(32)
    expect(appConfig(base).extra?.xmtpTestBot).toBe('ab'.repeat(32))

    process.env.LUNKO_XMTP_TEST_BOT = '@lunko'
    expect(() => appConfig(base)).toThrow(/inbox id/)
  })

  it('bundles the secure store for the messaging keys and keeps app data out of backups', () => {
    const config = appConfig(base)

    expect(config.plugins).toContainEqual(['expo-secure-store', { configureAndroidBackup: false }])
    expect(config.plugins).toContain('./plugins/with-no-backup.js')
    expect(config.android?.allowBackup).toBe(false)
  })

  it('shrinks release builds with keep rules for the wallet adapter', () => {
    expect(appConfig(base).plugins).toContain('./plugins/with-release-rules.js')
  })
})
