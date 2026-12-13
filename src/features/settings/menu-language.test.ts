import { beforeEach, describe, expect, it, jest } from '@jest/globals'
import { existsSync, readFileSync } from 'fs'
import { join } from 'path'

import { SETTINGS_COPY } from '@/features/settings/settings-copy'
import { copyIn, toUiLanguage } from '@/i18n/language'

// Menu › Language: the language chats are translated into and the language the app speaks, changed without a
// new sign-in. The account keeps it in the secure store, so a restart — a new start of the account store reading the
// same secure store — comes back in the chosen language.

/** The phone's secure store: it outlives a restart, so it lives outside the modules jest starts again. */
const mockKept = new Map<string, string>()

jest.mock('expo-secure-store', () => ({
  deleteItemAsync: async (key: string) => void mockKept.delete(key),
  getItemAsync: async (key: string) => mockKept.get(key) ?? null,
  setItemAsync: async (key: string, value: string) => void mockKept.set(key, value),
}))
// nanostores ships as ES modules jest does not load; a store here is a value with get and set.
jest.mock('nanostores', () => {
  return {
    atom: (initial: unknown) => {
      let value = initial
      return {
        get: () => value,
        set: (next: unknown) => {
          value = next
        },
      }
    },
    // One store or a list of them, as in nanostores.
    computed: (stores: { get(): unknown } | { get(): unknown }[], derive: (...values: unknown[]) => unknown) => ({
      get: () => (Array.isArray(stores) ? derive(...stores.map((store) => store.get())) : derive(stores.get())),
    }),
  }
})
jest.mock('@nanostores/react', () => ({ useStore: (store: { get: () => unknown }) => store.get() }))

type AccountStore = typeof import('@/features/account/data-access/account-store')

/** A fresh start of the app: the account store reads the secure store again. */
async function start(): Promise<AccountStore> {
  jest.resetModules()
  const store = jest.requireActual<AccountStore>('@/features/account/data-access/account-store')
  await store.loadAccount()
  return store
}

const OLENA = { displayName: 'Olena', handle: 'olena_k', language: 'en', v: 1 }

beforeEach(() => {
  mockKept.clear()
  mockKept.set('account.profile', JSON.stringify(OLENA))
})

describe('the language in Menu', () => {
  it('changes the language of translation and of the app at once', async () => {
    const store = await start()
    expect(store.$readerLanguage.get()).toBe('en')

    await store.chooseLanguage('uk')

    expect(store.$readerLanguage.get()).toBe('uk')
    expect(copyIn(SETTINGS_COPY, toUiLanguage(store.$readerLanguage.get())).title).toBe('Меню')
  })

  it('keeps the choice after a restart, with the same @name and name', async () => {
    await (await start()).chooseLanguage('de')

    const again = await start()
    const account = again.$account.get()

    expect(again.$readerLanguage.get()).toBe('de')
    expect(account).toEqual({ profile: { displayName: 'Olena', handle: 'olena_k', language: 'de' }, status: 'ready' })
  })

  it('reads in a language the app does not speak yet, and speaks English then', async () => {
    const store = await start()

    await store.chooseLanguage('ja')

    expect(store.$readerLanguage.get()).toBe('ja')
    expect(toUiLanguage(store.$readerLanguage.get())).toBe('en')
  })

  it('ignores a language the translator does not know, and changes nothing without an account', async () => {
    const store = await start()
    await store.chooseLanguage('xx')
    expect(store.$readerLanguage.get()).toBe('en')

    mockKept.clear()
    const signedOut = await start()
    await signedOut.chooseLanguage('uk')
    expect(mockKept.size).toBe(0)
  })
})

describe('the Language row', () => {
  const source = (file: string) => {
    const path = join(__dirname, file)
    return existsSync(path) ? readFileSync(path, 'utf8') : ''
  }

  it('sits in Menu with the language in its own name under it and opens the list', () => {
    expect(source('settings-feature-entry.tsx')).toMatch(
      /onPress=\{\(\) => router\.push\('\/settings\/language'\)\}\s+subtitle=\{languageOwnName\(profile\.language\)\}\s+subtitleLines=\{0\}\s+title=\{copy\.language\}\s+titleLines=\{2\}/,
    )
  })

  it('opens the same list as sign-in and saves the choice with the account', () => {
    const screen = source('settings-feature-language.tsx')
    expect(screen).toContain('<AccountUiLanguageList')
    expect(screen).toContain('chooseLanguage(code)')
  })
})
