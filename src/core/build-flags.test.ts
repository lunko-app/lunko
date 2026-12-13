import { afterEach, describe, expect, it, jest } from '@jest/globals'
import type { ConfigContext } from 'expo/config'
import path from 'path'

import appConfig from '../../app.config'
import { resolveBuildFlags } from './build-flags'
import { getDeviceRolePolicy, resolveDeviceRole } from './device-role'

jest.mock('uniwind/metro', () => ({ withUniwindConfig: (config: unknown) => config }))

type MetroConfig = { resolver: { blockList: RegExp[] | RegExp; sourceExts: string[] } }

const savedEnv = { ...process.env }

function loadMetro(env: Record<string, string | undefined>): MetroConfig {
  for (const [key, val] of Object.entries(env)) {
    if (val === undefined) delete process.env[key]
    else process.env[key] = val
  }
  let loaded: MetroConfig | undefined
  jest.isolateModules(() => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    loaded = require('../../metro.config.js') as MetroConfig
  })
  return loaded as MetroConfig
}

const isBlocked = (config: MetroConfig, path: string) =>
  ([] as RegExp[]).concat(config.resolver.blockList).some((pattern) => pattern.test(path))

describe('Build flags (safe, pq, desktop, flavor, community)', () => {
  afterEach(() => {
    process.env = { ...savedEnv }
    jest.resetModules()
  })

  it('defaults optional capability flags to false and flavor to seeker', () => {
    const flags = resolveBuildFlags({})
    expect(flags).toEqual({
      community: false,
      desktop: false,
      deviceTools: true,
      flavor: 'seeker',
      pq: false,
      safe: false,
    })
  })

  it('automatically maps LUNKO_DESKTOP=1 to desktop flavor and companion_no_money_keys role', () => {
    process.env.LUNKO_DESKTOP = '1'
    delete process.env.LUNKO_FLAVOR
    delete process.env.LUNKO_ANDROID_PACKAGE
    delete process.env.LUNKO_DEVICE_TOOLS
    delete process.env.LUNKO_COMMUNITY
    const expo = appConfig({ config: { android: {}, name: 'LUNKO', slug: 'lunko' } } as unknown as ConfigContext)
    const buildFlags = expo.extra?.buildFlags

    expect(buildFlags).toEqual({
      community: false,
      desktop: true,
      deviceTools: true,
      flavor: 'desktop',
      pq: false,
      safe: false,
    })
    const role = resolveDeviceRole(buildFlags)
    expect(role).toBe('companion_no_money_keys')
    expect(getDeviceRolePolicy(role).canHoldMoneyKeys).toBe(false)
  })

  it('exposes safe, pq, play/ios flavors and refuses LUNKO_PQ=1 on store package app.lunko', () => {
    process.env.LUNKO_FLAVOR = 'play'
    process.env.LUNKO_SAFE = '1'
    process.env.LUNKO_DEVICE_TOOLS = '0'
    process.env.LUNKO_COMMUNITY = '1'
    delete process.env.LUNKO_ANDROID_PACKAGE
    const expo = appConfig({ config: { android: {}, name: 'LUNKO', slug: 'lunko' } } as unknown as ConfigContext)

    expect(expo.extra?.buildFlags).toEqual({
      community: true,
      desktop: false,
      deviceTools: false,
      flavor: 'play',
      pq: false,
      safe: true,
    })

    expect(() =>
      resolveBuildFlags({
        androidPackage: 'app.lunko',
        pq: true,
      }),
    ).toThrow(/LUNKO_PQ=1 cannot go into a store build/)

    expect(() => resolveBuildFlags({ flavor: 'unknown-store' })).toThrow(/Invalid build flavor/)
  })

  it('reads the community preview flag, off unless asked for', () => {
    expect(resolveBuildFlags({}).community).toBe(false)
    expect(resolveBuildFlags({ community: '1' }).community).toBe(true)
    expect(resolveBuildFlags({ community: true }).community).toBe(true)
    expect(resolveBuildFlags({ community: '0' }).community).toBe(false)
    expect(resolveBuildFlags({ community: 'yes' }).community).toBe(false)
  })

  it('never shows the community preview in a build with the store application id', () => {
    expect(resolveBuildFlags({ androidPackage: 'app.lunko', community: true }).community).toBe(false)
    expect(resolveBuildFlags({ androidPackage: ' app.lunko ', community: '1' }).community).toBe(false)
    expect(resolveBuildFlags({ androidPackage: 'app.lunko.dev', community: '1' }).community).toBe(true)
  })

  it('never resolves device tools for the store application id, whatever the inputs say', () => {
    expect(resolveBuildFlags({ androidPackage: 'app.lunko' }).deviceTools).toBe(false)
    expect(resolveBuildFlags({ androidPackage: ' app.lunko ', deviceTools: true }).deviceTools).toBe(false)
    expect(resolveBuildFlags({ androidPackage: 'app.lunko', deviceTools: '1' }).deviceTools).toBe(false)
    // Other ids behave as before: on by default, off when asked.
    expect(resolveBuildFlags({ androidPackage: 'app.lunko.dev' }).deviceTools).toBe(true)
    expect(resolveBuildFlags({ androidPackage: 'app.lunko.dev', deviceTools: false }).deviceTools).toBe(false)
    expect(resolveBuildFlags({ androidPackage: 'app.lunko.preview', deviceTools: '1' }).deviceTools).toBe(true)
    expect(resolveBuildFlags({ deviceTools: '0' }).deviceTools).toBe(false)
  })

  it('reads the application id of the running build from the Expo config', () => {
    let flags: { deviceTools: boolean } | undefined
    jest.isolateModules(() => {
      jest.doMock('expo-constants', () => ({
        __esModule: true,
        default: { expoConfig: { android: { package: 'app.lunko' }, extra: { buildFlags: { deviceTools: true } } } },
      }))
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      flags = (require('./build-flags') as typeof import('./build-flags')).BUILD_FLAGS
    })
    jest.dontMock('expo-constants')
    expect(flags?.deviceTools).toBe(false)

    jest.isolateModules(() => {
      jest.doMock('expo-constants', () => ({
        __esModule: true,
        default: {
          expoConfig: { android: { package: 'app.lunko.dev' }, extra: { buildFlags: { deviceTools: true } } },
        },
      }))
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      flags = (require('./build-flags') as typeof import('./build-flags')).BUILD_FLAGS
    })
    jest.dontMock('expo-constants')
    expect(flags?.deviceTools).toBe(true)
  })

  it('keeps the device tools out of the bundle for LUNKO_DEVICE_TOOLS=0 or the store id alone', () => {
    const toolFiles = [
      '/home/ci/app/src/app/tools/name.tsx',
      path.win32.join('C:\\', 'ci', 'app', 'src', 'app', 'settings', 'cluster.tsx'),
    ]
    const people = (metro: MetroConfig) => {
      for (const file of toolFiles) expect(isBlocked(metro, file)).toBe(true)
      expect(metro.resolver.sourceExts.slice(0, 2)).toEqual(['people.tsx', 'people.ts'])
    }
    const withTools = (metro: MetroConfig) => {
      for (const file of toolFiles) expect(isBlocked(metro, file)).toBe(false)
      expect(metro.resolver.sourceExts).not.toContain('people.tsx')
    }
    people(loadMetro({ LUNKO_ANDROID_PACKAGE: undefined, LUNKO_DEVICE_TOOLS: '0' }))
    people(loadMetro({ LUNKO_ANDROID_PACKAGE: 'app.lunko', LUNKO_DEVICE_TOOLS: undefined }))
    people(loadMetro({ LUNKO_ANDROID_PACKAGE: ' app.lunko ', LUNKO_DEVICE_TOOLS: '1' }))
    withTools(loadMetro({ LUNKO_ANDROID_PACKAGE: undefined, LUNKO_DEVICE_TOOLS: undefined }))
    withTools(loadMetro({ LUNKO_ANDROID_PACKAGE: 'app.lunko.dev', LUNKO_DEVICE_TOOLS: undefined }))
    withTools(loadMetro({ LUNKO_ANDROID_PACKAGE: 'app.lunko.preview', LUNKO_DEVICE_TOOLS: '1' }))
  })

  it('gates *.safe.ts(x) and *.desktop.ts(x) files in Metro when flags are off vs on', () => {
    const defaultMetro = loadMetro({ LUNKO_DESKTOP: undefined, LUNKO_PQ: undefined, LUNKO_SAFE: undefined })
    expect(isBlocked(defaultMetro, '/app/src/features/vault/entry.safe.tsx')).toBe(true)
    expect(isBlocked(defaultMetro, '/app/src/features/companion/entry.desktop.tsx')).toBe(true)
    expect(defaultMetro.resolver.sourceExts).not.toContain('safe.tsx')
    expect(defaultMetro.resolver.sourceExts).not.toContain('desktop.tsx')

    const safeDesktopMetro = loadMetro({ LUNKO_DESKTOP: '1', LUNKO_SAFE: '1' })
    expect(isBlocked(safeDesktopMetro, '/app/src/features/vault/entry.safe.tsx')).toBe(false)
    expect(isBlocked(safeDesktopMetro, '/app/src/features/companion/entry.desktop.tsx')).toBe(false)
    expect(safeDesktopMetro.resolver.sourceExts).toContain('safe.tsx')
    expect(safeDesktopMetro.resolver.sourceExts).toContain('desktop.tsx')
  })
})
