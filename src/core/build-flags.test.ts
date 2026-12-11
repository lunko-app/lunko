import { afterEach, describe, expect, it, jest } from '@jest/globals'
import type { ConfigContext } from 'expo/config'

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

describe('Seam (9) — Build flags (safe, pq, desktop, flavor)', () => {
  afterEach(() => {
    process.env = { ...savedEnv }
    jest.resetModules()
  })

  it('defaults optional capability flags to false and flavor to seeker', () => {
    const flags = resolveBuildFlags({})
    expect(flags).toEqual({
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
    const expo = appConfig({ config: { android: {}, name: 'LUNKO', slug: 'lunko' } } as unknown as ConfigContext)
    const buildFlags = expo.extra?.buildFlags

    expect(buildFlags).toEqual({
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
    const expo = appConfig({ config: { android: {}, name: 'LUNKO', slug: 'lunko' } } as unknown as ConfigContext)

    expect(expo.extra?.buildFlags).toEqual({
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
