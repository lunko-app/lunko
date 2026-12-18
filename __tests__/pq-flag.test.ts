import { afterEach, describe, expect, it, jest } from '@jest/globals'
import path from 'path'

// The optional module in modules/practice-vault is a build flag (LUNKO_PQ=1, off by default). Without it
// Metro must not crawl a single file of the module; with it the `*.pq` door wins.

// The CSS layer's Metro wrapper loads Tailwind, which cannot run inside jest; the flag does not touch it.
jest.mock('uniwind/metro', () => ({ withUniwindConfig: (config: unknown) => config }))

type MetroConfig = { resolver: { blockList: RegExp[] | RegExp; sourceExts: string[] } }

function metroWith(flag: string | undefined): MetroConfig {
  const before = process.env.LUNKO_PQ
  if (flag === undefined) delete process.env.LUNKO_PQ
  else process.env.LUNKO_PQ = flag
  let config: MetroConfig | undefined
  jest.isolateModules(() => {
    // Metro reads the flag when its config loads, so each case loads a fresh copy: this import stays a require.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    config = require('../metro.config.js') as MetroConfig
  })
  if (before === undefined) delete process.env.LUNKO_PQ
  else process.env.LUNKO_PQ = before
  return config as MetroConfig
}

const blocked = (config: MetroConfig, file: string) =>
  ([] as RegExp[]).concat(config.resolver.blockList).some((re) => re.test(file))

/** A file of this repository, with this machine's separators (backslashes on Windows). */
const inRepo = (...parts: string[]) => path.join(__dirname, '..', ...parts)

const VAULT_FILES = [
  inRepo('src', 'app', '(wallet)', 'practice-vault', 'index.tsx'),
  '/home/ci/app/src/app/(wallet)/practice-vault/protected.tsx',
  '/home/ci/app/modules/practice-vault/ui/practice-vault-screen.tsx',
  '/home/ci/app/modules/practice-vault/practice-vault-copy.ts',
  '/home/ci/app/src/features/practice-vault-gate/gate.pq.tsx',
  inRepo('modules', 'practice-vault', 'signer.ts'),
  path.win32.join('C:\\', 'work', 'app', 'modules', 'practice-vault', 'signer.ts'),
]

describe('LUNKO_PQ build flag', () => {
  afterEach(() => {
    jest.resetModules()
  })

  it('keeps every vault file out of a build without the flag', () => {
    const config = metroWith(undefined)
    for (const file of VAULT_FILES) expect(blocked(config, file)).toBe(true)
    expect(blocked(config, '/home/ci/app/src/features/practice-vault-gate/gate.tsx')).toBe(false)
    expect(blocked(config, '/home/ci/app/src/features/wallet/money-feature-home.tsx')).toBe(false)
    expect(config.resolver.sourceExts).not.toContain('pq.tsx')
    expect(blocked(metroWith('0'), VAULT_FILES[2])).toBe(true)
  })

  it('lets the vault in with LUNKO_PQ=1, the *.pq door first', () => {
    const config = metroWith('1')
    for (const file of VAULT_FILES) expect(blocked(config, file)).toBe(false)
    expect(config.resolver.sourceExts.slice(0, 2)).toEqual(['pq.tsx', 'pq.ts'])
  })

  it('links the native signer only through the flag, never into a project made for the store', () => {
    expect(appConfigWith({}).plugins).toContainEqual(['./plugins/with-pq-flag.js', { storePackage: 'app.lunko' }])
    expect(appConfigWith({}).plugins).toContainEqual(['./plugins/with-store-abi.js', { storePackage: 'app.lunko' }])
    expect(appConfigWith({}).plugins).toContainEqual([
      './plugins/with-store-packaging.js',
      { storePackage: 'app.lunko' },
    ])
    expect(appConfigWith({}).plugins).toContainEqual(['./plugins/with-store-release.js', { storePackage: 'app.lunko' }])
  })

  it('goes to the store as release 1.3.0, versionCode 11', () => {
    const store = appConfigWith({ LUNKO_ANDROID_PACKAGE: 'app.lunko' })
    expect(store.version).toBe('1.3.0')
    expect(store.android.versionCode).toBe(11)
  })

  it('refuses the flag in a store build when the config loads', () => {
    expect(() => appConfigWith({ LUNKO_ANDROID_PACKAGE: 'app.lunko', LUNKO_PQ: '1' })).toThrow(
      'LUNKO_PQ=1 cannot go into a store build',
    )
    expect(() => appConfigWith({ LUNKO_ANDROID_PACKAGE: ' app.lunko ', LUNKO_PQ: ' 1 ' })).toThrow('store build')
    // The store build without the flag, and the flag with any other id, load as before.
    expect(appConfigWith({ LUNKO_ANDROID_PACKAGE: 'app.lunko' }).android.package).toBe('app.lunko')
    expect(appConfigWith({ LUNKO_ANDROID_PACKAGE: 'app.lunko', LUNKO_PQ: '0' }).android.package).toBe('app.lunko')
    expect(appConfigWith({ LUNKO_PQ: '1' }).android.package).toBe('app.lunko.dev')
    expect(appConfigWith({ LUNKO_ANDROID_PACKAGE: 'app.lunko.preview', LUNKO_PQ: '1' }).android.package).toBe(
      'app.lunko.preview',
    )
  })
})

const ENV_NAMES = [
  'LUNKO_ANDROID_PACKAGE',
  'LUNKO_PQ',
  'LUNKO_DEVICE_TOOLS',
  'LUNKO_LOCAL_CLEARTEXT',
  'LUNKO_MARKET_EDGE_URL',
  'LUNKO_EDGE_URL',
  'LUNKO_XMTP_URL',
  'LUNKO_IDENTITY_URI',
] as const
type Env = Partial<Record<(typeof ENV_NAMES)[number], string>>
type LoadedConfig = { android: { package: string; versionCode: number }; plugins: unknown[]; version: string }

/** app.config.ts as Expo loads it, with these variables set, the other build variables unset. */
function appConfigWith(env: Env): LoadedConfig {
  const names = ENV_NAMES
  const before = names.map((name) => process.env[name])
  for (const name of names) {
    if (env[name] === undefined) delete process.env[name]
    else process.env[name] = env[name]
  }
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const appConfig = require('../app.config').default as (ctx: { config: object }) => LoadedConfig
    return appConfig({ config: {} })
  } finally {
    names.forEach((name, i) => {
      if (before[i] === undefined) delete process.env[name]
      else process.env[name] = before[i]
    })
  }
}
