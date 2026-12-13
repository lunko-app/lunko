import { afterEach, describe, expect, it } from '@jest/globals'
import type { ConfigContext, ExpoConfig } from 'expo/config'

import appConfig from '../app.config'
import { isPeopleBuild, storeBuildProblems } from '../plugins/store-build'

// A build with the store's application id is a build for people without any variable, and the
// config stops on anything that only belongs on a developer's desk. Other ids build as before.

const BUILD_VARIABLES = [
  'LUNKO_ANDROID_PACKAGE',
  'LUNKO_COMMUNITY',
  'LUNKO_DESKTOP',
  'LUNKO_DEVICE_TOOLS',
  'LUNKO_EDGE_URL',
  'LUNKO_FLAVOR',
  'LUNKO_IDENTITY_URI',
  'LUNKO_LOCAL_CLEARTEXT',
  'LUNKO_MARKET_EDGE_URL',
  'LUNKO_MIA_INBOX',
  'LUNKO_PQ',
  'LUNKO_SAFE',
  'LUNKO_XMTP_TEST_BOT',
  'LUNKO_XMTP_URL',
] as const
type Env = Partial<Record<(typeof BUILD_VARIABLES)[number], string>>

const saved = { ...process.env }
const base = { config: { android: {}, name: 'base', slug: 'base' } } as unknown as ConfigContext

/** app.config.ts as Expo evaluates it, with exactly these build variables set. */
function configWith(env: Env): ExpoConfig {
  for (const name of BUILD_VARIABLES) delete process.env[name]
  Object.assign(process.env, env)
  return appConfig(base)
}

const STORE = { LUNKO_ANDROID_PACKAGE: 'app.lunko' }
const SPEECH = 'expo-speech-recognition'
const hasSpeech = (config: ExpoConfig) =>
  (config.plugins ?? []).some((plugin) => (Array.isArray(plugin) ? plugin[0] : plugin) === SPEECH)

describe('store build guard in app.config.ts', () => {
  afterEach(() => {
    process.env = { ...saved }
  })

  it('makes a build for people from the store id alone', () => {
    const config = configWith(STORE)
    expect(config.android?.package).toBe('app.lunko')
    expect(config.extra?.deviceTools).toBe(false)
    expect(config.extra?.buildFlags).toEqual({
      community: false,
      desktop: false,
      deviceTools: false,
      flavor: 'seeker',
      pq: false,
      safe: false,
    })
    expect(config.android?.blockedPermissions).toContain('android.permission.RECORD_AUDIO')
    expect(hasSpeech(config)).toBe(false)
    expect(config.plugins).not.toContain('./plugins/with-local-cleartext.js')
    expect(config.extra?.marketEdgeUrl).toBeUndefined()
  })

  it('takes LUNKO_DEVICE_TOOLS=0 and LUNKO_COMMUNITY=0 in a store build', () => {
    const config = configWith({ ...STORE, LUNKO_COMMUNITY: '0', LUNKO_DEVICE_TOOLS: '0' })
    expect(config.extra?.buildFlags).toMatchObject({ community: false, deviceTools: false })
  })

  it('stops a store build that asks for the community preview', () => {
    expect(() => configWith({ ...STORE, LUNKO_COMMUNITY: '1' })).toThrow(
      'LUNKO_COMMUNITY=1 cannot go into a store build',
    )
    expect(() => configWith({ LUNKO_ANDROID_PACKAGE: ' app.lunko ', LUNKO_COMMUNITY: ' 1 ' })).toThrow('store build')
    // Another id keeps the preview.
    expect(configWith({ LUNKO_COMMUNITY: '1' }).extra?.buildFlags).toMatchObject({ community: true })
  })

  it('stops a store build that asks for the device tools', () => {
    expect(() => configWith({ ...STORE, LUNKO_DEVICE_TOOLS: '1' })).toThrow(
      'LUNKO_DEVICE_TOOLS=1 cannot go into a store build',
    )
    expect(() => configWith({ LUNKO_ANDROID_PACKAGE: ' app.lunko ', LUNKO_DEVICE_TOOLS: ' 1 ' })).toThrow('store build')
  })

  it('stops a store build with plain HTTP to the phone, the optional module or a development market Edge', () => {
    expect(() => configWith({ ...STORE, LUNKO_LOCAL_CLEARTEXT: '1' })).toThrow(
      'LUNKO_LOCAL_CLEARTEXT=1 cannot go into a store build',
    )
    expect(() => configWith({ ...STORE, LUNKO_PQ: '1' })).toThrow('LUNKO_PQ=1 cannot go into a store build')
    expect(() => configWith({ ...STORE, LUNKO_MARKET_EDGE_URL: 'https://market.example.org' })).toThrow(
      'LUNKO_MARKET_EDGE_URL cannot go into a store build',
    )
  })

  it('stops a store build that names a development bot or another Mia', () => {
    expect(() => configWith({ ...STORE, LUNKO_XMTP_TEST_BOT: 'ab'.repeat(32) })).toThrow(
      'LUNKO_XMTP_TEST_BOT cannot go into a store build',
    )
    expect(() => configWith({ ...STORE, LUNKO_MIA_INBOX: 'cd'.repeat(32) })).toThrow(
      'LUNKO_MIA_INBOX cannot go into a store build',
    )
    // The store build names the hosted Mia and no test bot.
    const store = configWith(STORE)
    expect(store.extra?.xmtpTestBot).toBeUndefined()
    expect(store.extra?.miaInbox).toBe(store.extra?.hostedMiaInbox)
    // Another id keeps both settings.
    const dev = configWith({ LUNKO_MIA_INBOX: 'cd'.repeat(32), LUNKO_XMTP_TEST_BOT: 'ab'.repeat(32) })
    expect(dev.extra?.xmtpTestBot).toBe('ab'.repeat(32))
    expect(dev.extra?.miaInbox).toBe('cd'.repeat(32))
  })

  it('stops a store build whose servers are not https', () => {
    expect(() => configWith({ ...STORE, LUNKO_EDGE_URL: 'http://localhost:8787' })).toThrow(
      'LUNKO_EDGE_URL must be an https address',
    )
    expect(() => configWith({ ...STORE, LUNKO_XMTP_URL: 'http://127.0.0.1:5050' })).toThrow(
      'LUNKO_XMTP_URL must be an https address',
    )
    expect(() => configWith({ ...STORE, LUNKO_IDENTITY_URI: 'http://lunko.app' })).toThrow(
      'LUNKO_IDENTITY_URI must be an https address',
    )
    expect(() => configWith({ ...STORE, LUNKO_EDGE_URL: 'not a url' })).toThrow('LUNKO_EDGE_URL must be an https')
    const hosted = configWith({
      ...STORE,
      LUNKO_EDGE_URL: 'https://edge.example.org/',
      LUNKO_XMTP_URL: 'https://xmtp.example.org',
    })
    expect(hosted.extra?.edgeUrl).toBe('https://edge.example.org')
    expect(hosted.extra?.xmtpUrl).toBe('https://xmtp.example.org')
  })

  it('names every problem at once', () => {
    expect(() => configWith({ ...STORE, LUNKO_DEVICE_TOOLS: '1', LUNKO_LOCAL_CLEARTEXT: '1' })).toThrow(
      /LUNKO_DEVICE_TOOLS=1[^]*LUNKO_LOCAL_CLEARTEXT=1/,
    )
  })

  it('builds every other id exactly as before', () => {
    const dev = configWith({})
    expect(dev.android?.package).toBe('app.lunko.dev')
    expect(dev.extra?.deviceTools).toBe(true)
    expect(dev.android?.blockedPermissions).not.toContain('android.permission.RECORD_AUDIO')
    expect(hasSpeech(dev)).toBe(true)

    const local = configWith({
      LUNKO_DEVICE_TOOLS: '1',
      LUNKO_EDGE_URL: 'http://localhost:8787',
      LUNKO_LOCAL_CLEARTEXT: '1',
      LUNKO_MARKET_EDGE_URL: 'http://localhost:8788',
      LUNKO_PQ: '1',
      LUNKO_XMTP_URL: 'http://127.0.0.1:5050',
    })
    expect(local.extra?.deviceTools).toBe(true)
    expect(local.extra?.marketEdgeUrl).toBe('http://localhost:8788')
    expect(local.plugins).toContain('./plugins/with-local-cleartext.js')

    const people = configWith({ LUNKO_ANDROID_PACKAGE: 'app.lunko.preview', LUNKO_DEVICE_TOOLS: '0' })
    expect(people.extra?.deviceTools).toBe(false)
    expect(hasSpeech(people)).toBe(false)
  })

  it('turns every setting of the development client off in a store build only', () => {
    // app.json's plugins reach app.config.ts as the config it extends.
    const menu = ['expo-dev-client', { showMenuAtLaunch: false, skipOnboarding: true }]
    const withClient = {
      config: { android: {}, name: 'base', plugins: [menu, 'expo-router'], slug: 'base' },
    } as unknown as ConfigContext
    const clientWith = (env: Env) => {
      for (const name of BUILD_VARIABLES) delete process.env[name]
      Object.assign(process.env, env)
      const plugins = appConfig(withClient).plugins ?? []
      expect(plugins).toContain('expo-router')
      return plugins.filter((plugin) => (Array.isArray(plugin) ? plugin[0] : plugin) === 'expo-dev-client')
    }
    // Kept, not dropped: without it in the config, expo prebuild applies it by itself with the launcher scheme.
    expect(clientWith(STORE)).toEqual([['expo-dev-client', { addGeneratedScheme: false }]])
    expect(clientWith({})).toEqual([menu])
    expect(clientWith({ LUNKO_ANDROID_PACKAGE: 'app.lunko.preview', LUNKO_DEVICE_TOOLS: '0' })).toEqual([menu])
  })
})

describe('store build decision', () => {
  it('is a build for people with LUNKO_DEVICE_TOOLS=0 or the store id', () => {
    expect(isPeopleBuild({ LUNKO_DEVICE_TOOLS: '0' })).toBe(true)
    expect(isPeopleBuild({ LUNKO_ANDROID_PACKAGE: 'app.lunko' })).toBe(true)
    expect(isPeopleBuild({ LUNKO_ANDROID_PACKAGE: 'app.lunko', LUNKO_DEVICE_TOOLS: '1' })).toBe(true)
    expect(isPeopleBuild({})).toBe(false)
    expect(isPeopleBuild({ LUNKO_ANDROID_PACKAGE: 'app.lunko.dev' })).toBe(false)
    expect(isPeopleBuild({ LUNKO_ANDROID_PACKAGE: 'app.lunkox' })).toBe(false)
  })

  it('finds no problem for other ids, whatever they carry', () => {
    expect(
      storeBuildProblems({ LUNKO_COMMUNITY: '1', LUNKO_DEVICE_TOOLS: '1', LUNKO_EDGE_URL: 'http://x', LUNKO_PQ: '1' }),
    ).toEqual([])
    expect(storeBuildProblems({ LUNKO_ANDROID_PACKAGE: 'app.lunko' })).toEqual([])
  })
})
