import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'

import { afterEach, describe, expect, it, jest } from '@jest/globals'

import { createMemoryRecordStore } from '../encrypted-kv'
import { configureLocalStore } from '../local-store'
import { createMemorySecureKV } from '../secure-kv'

import * as mmkvFacade from './mmkv'
import * as secureStoreFacade from './secure-store'

jest.mock('@tauri-apps/api/core', () => ({ invoke: async () => null }))

// The computer keeps everything in its own encrypted store. The browser's localStorage and
// sessionStorage keep plain text on the disk, so nothing of LUNKO may ever go there: not the facades the
// screens use, and not any other source file.

const SRC = join(__dirname, '..', '..', '..')
const METHODS = ['clear', 'getItem', 'key', 'removeItem', 'setItem'] as const

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) return sourceFiles(path)
    return /\.(ts|tsx|js)$/.test(name) && !/\.test\.tsx?$/.test(name) ? [path] : []
  })
}

/** The code of a file without its comments: a comment may name localStorage to say it is not used. */
function code(text: string): string {
  return text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/.*$/gm, '$1')
}

/**
 * The browser's two stores, as the window has them, put in place for one test. Reaching for either and
 * every call on a `Storage` is written down, as `local.setItem` or `session.getItem`.
 */
const GLOBALS = ['localStorage', 'sessionStorage', 'Storage'] as const
const before = new Map(GLOBALS.map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)]))

function watchWebStorage(): string[] {
  const calls: string[] = []
  class Storage {
    constructor(readonly area: 'local' | 'session') {}
  }
  for (const method of METHODS) {
    Object.defineProperty(Storage.prototype, method, {
      configurable: true,
      value(this: Storage) {
        calls.push(`${this.area}.${method}`)
        return null
      },
    })
  }
  const stores = { localStorage: new Storage('local'), sessionStorage: new Storage('session') }
  for (const [name, store] of Object.entries(stores)) {
    Object.defineProperty(globalThis, name, {
      configurable: true,
      get: () => {
        calls.push(name)
        return store
      },
    })
  }
  Object.defineProperty(globalThis, 'Storage', { configurable: true, value: Storage, writable: true })
  return calls
}

afterEach(() => {
  for (const name of GLOBALS) {
    const descriptor = before.get(name)
    if (descriptor) Object.defineProperty(globalThis, name, descriptor)
    else Reflect.deleteProperty(globalThis, name)
  }
})

describe("the computer's storage and the browser's own", () => {
  it('MMKV and SecureStore write, read and delete without one call to localStorage or sessionStorage', async () => {
    const calls = watchWebStorage()
    const records = createMemoryRecordStore()
    const secureKV = createMemorySecureKV()
    const hub = configureLocalStore({ records, secureKV })
    await hub.open()

    const look = mmkvFacade.createMMKV({ id: 'lunko-look' })
    look.set('look', '{"theme":"twilight"}')
    look.set('taps', 3)
    expect(look.getString('look')).toBe('{"theme":"twilight"}')
    expect(look.getNumber('taps')).toBe(3)
    look.remove('taps')
    expect(mmkvFacade.existsMMKV('lunko-look')).toBe(true)
    expect(mmkvFacade.deleteMMKV('lunko-look')).toBe(true)

    await secureStoreFacade.setItemAsync('device.key', 'seed')
    expect(await secureStoreFacade.getItemAsync('device.key')).toBe('seed')
    await secureStoreFacade.deleteItemAsync('device.key')

    await hub.flush()
    await configureLocalStore({ records, secureKV }).open()
    expect(calls).toEqual([])

    // The watch itself sees a call, so an empty list above means there was none.
    const web = globalThis as unknown as Record<
      'localStorage' | 'sessionStorage',
      { getItem: (key: string) => unknown; setItem: (key: string, value: string) => void }
    >
    web.localStorage.setItem('probe', '1')
    web.sessionStorage.getItem('probe')
    expect(calls).toEqual(['localStorage', 'local.setItem', 'sessionStorage', 'session.getItem'])
  })

  it('no source file names localStorage or sessionStorage in its code', () => {
    const named = sourceFiles(SRC)
      .filter((file) => /\b(localStorage|sessionStorage)\b/.test(code(readFileSync(file, 'utf8'))))
      .map((file) => relative(SRC, file))
    expect(named).toEqual([])
  })
})
