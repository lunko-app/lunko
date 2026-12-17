import { describe, expect, it } from '@jest/globals'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const root = join(__dirname, '..')
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as {
  dependencies: Record<string, string>
  devDependencies?: Record<string, string>
}
const allDependencies = { ...pkg.dependencies, ...pkg.devDependencies }

describe('pinned stack', () => {
  it('pins react-native and react exactly', () => {
    expect(pkg.dependencies['react-native']).toBe('0.88.0')
    expect(pkg.dependencies.react).toBe('19.3.0')
  })

  it('uses @solana/kit and never the legacy web3.js client', () => {
    expect(allDependencies['@solana/kit']).toBeDefined()
    expect(allDependencies['@solana/web3.js']).toBeUndefined()
  })
})

describe('no client-side keys', () => {
  it('keeps notification delivery native and free of JavaScript Firebase clients', () => {
    const offending = Object.keys(allDependencies).filter((name) => /firebase|expo-notifications/i.test(name))

    expect(offending).toEqual([])
  })

  it('has no Firebase client configuration in the repository', () => {
    expect(existsSync(join(root, 'google-services.json'))).toBe(false)
    expect(existsSync(join(root, 'GoogleService-Info.plist'))).toBe(false)
  })

  it('keeps provider keys out of public environment variables', () => {
    const example = readFileSync(join(root, '.env.example'), 'utf8')
    const publicVars = example.split(/\r?\n/).filter((line) => line.startsWith('EXPO_PUBLIC_'))

    expect(publicVars).toEqual([])
  })
})
