import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'

import { beforeEach, describe, expect, it, jest } from '@jest/globals'

import { createMemoryRecordStore } from '../encrypted-kv'
import { configureLocalStore } from '../local-store'
import { createMemorySecureKV } from '../secure-kv'

import * as mmkvFacade from './mmkv'
import * as secureStoreFacade from './secure-store'

jest.mock('@tauri-apps/api/core', () => ({ invoke: async () => null }))

const SRC = join(__dirname, '..', '..', '..')

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) return sourceFiles(path)
    return /\.(ts|tsx)$/.test(name) && !/\.test\.tsx?$/.test(name) ? [path] : []
  })
}

/** Every name the app imports from `pkg` (named imports and `ns.name` uses of a namespace import). */
function namesUsedFrom(pkg: string): Set<string> {
  const names = new Set<string>()
  const escaped = pkg.replace(/[-/]/g, (char) => `\\${char}`)
  for (const file of sourceFiles(SRC)) {
    const text = readFileSync(file, 'utf8')
    for (const match of text.matchAll(new RegExp(`import\\s+(type\\s+)?\\{([^}]+)\\}\\s+from\\s+'${escaped}'`, 'g'))) {
      if (match[1]) continue
      for (const part of match[2].split(',')) {
        const name = part
          .trim()
          .replace(/^type\s+/, '')
          .split(/\s+as\s+/)[0]
        if (name && !part.trim().startsWith('type ')) names.add(name)
      }
    }
    const namespace = new RegExp(`import\\s+\\*\\s+as\\s+(\\w+)\\s+from\\s+'${escaped}'`).exec(text)?.[1]
    if (namespace) {
      for (const use of text.matchAll(new RegExp(`\\b${namespace}\\.(\\w+)`, 'g'))) names.add(use[1])
    }
    for (const required of text.matchAll(new RegExp(`\\{([^{}]+)\\}\\s*=\\s*require\\('${escaped}'\\)`, 'g'))) {
      for (const part of required[1].split(',')) names.add(part.trim().split(':')[0].trim())
    }
  }
  return names
}

describe('the web facades of react-native-mmkv and expo-secure-store', () => {
  let secureKV: ReturnType<typeof createMemorySecureKV>
  let records: ReturnType<typeof createMemoryRecordStore>
  let hub: ReturnType<typeof configureLocalStore>

  beforeEach(async () => {
    secureKV = createMemorySecureKV()
    records = createMemoryRecordStore()
    hub = configureLocalStore({ records, secureKV })
    await hub.open()
  })

  it('give every name the app uses from either package', () => {
    const types = new Set(['SecureStoreOptions', 'MMKV'])
    for (const name of namesUsedFrom('react-native-mmkv')) {
      if (!types.has(name)) expect(mmkvFacade).toHaveProperty(name)
    }
    for (const name of namesUsedFrom('expo-secure-store')) {
      if (!types.has(name)) expect(secureStoreFacade).toHaveProperty(name)
    }
    expect(namesUsedFrom('expo-secure-store').has('getItemAsync')).toBe(true)
    expect(namesUsedFrom('react-native-mmkv').has('createMMKV')).toBe(true)
  })

  it('MMKV keeps values encrypted and returns them after a restart', async () => {
    const look = mmkvFacade.createMMKV({ id: 'lunko-look' })
    look.set('look', '{"theme":"twilight"}')
    look.set('taps', 3)
    expect(look.isEncrypted).toBe(true)
    expect(look.getString('look')).toBe('{"theme":"twilight"}')
    expect(look.getNumber('taps')).toBe(3)
    expect(() => look.getBuffer('look')).toThrow()

    await hub.flush()
    await configureLocalStore({ records, secureKV }).open()
    expect(mmkvFacade.createMMKV({ id: 'lunko-look' }).getString('look')).toBe('{"theme":"twilight"}')
    const disk = Buffer.concat(records.snapshot().map((record) => Buffer.from(record.data))).toString('latin1')
    expect(disk).not.toContain('twilight')
  })

  it('MMKV stores stay apart and delete their own records', async () => {
    mmkvFacade.createMMKV({ id: 'a' }).set('k', '1')
    mmkvFacade.createMMKV({ id: 'b' }).set('k', '2')
    expect(mmkvFacade.createMMKV({ id: 'a' }).getString('k')).toBe('1')
    expect(mmkvFacade.deleteMMKV('a')).toBe(true)
    expect(mmkvFacade.existsMMKV('a')).toBe(false)
    expect(mmkvFacade.createMMKV({ id: 'b' }).getString('k')).toBe('2')
  })

  it('SecureStore goes to SecureKV, keeps keychain services apart and refuses a fingerprint value', async () => {
    await secureStoreFacade.setItemAsync('device.key', 'seed', {
      keychainAccessible: secureStoreFacade.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
    })
    expect(await secureStoreFacade.getItemAsync('device.key')).toBe('seed')
    expect(secureKV.dump().get('device.key')).toBe('seed')

    await secureStoreFacade.setItemAsync('device.key', 'other', { keychainService: 'svc' })
    expect(secureKV.dump().get('svc.device.key')).toBe('other')
    expect(await secureStoreFacade.getItemAsync('device.key')).toBe('seed')

    await secureStoreFacade.deleteItemAsync('device.key')
    expect(await secureStoreFacade.getItemAsync('device.key')).toBeNull()
    await expect(secureStoreFacade.setItemAsync('x', 'y', { requireAuthentication: true })).rejects.toThrow()
    expect(() => secureStoreFacade.getItem()).toThrow()
    expect(await secureStoreFacade.isAvailableAsync()).toBe(true)
  })
})
