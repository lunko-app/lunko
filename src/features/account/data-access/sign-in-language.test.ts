import { beforeEach, describe, expect, it, jest } from '@jest/globals'

// What the phone keeps of the language picked at sign-in: read back by a new run of the app, never a code sign-in
// does not offer.

jest.mock('react-native-mmkv', () => {
  const disk = new Map<string, string>()
  return {
    createMMKV: ({ id }: { id: string }) => ({
      getString: (key: string) => disk.get(`${id}/${key}`),
      set: (key: string, value: string) => disk.set(`${id}/${key}`, String(value)),
    }),
    disk,
  }
})

const disk = () => jest.requireMock<{ disk: Map<string, string> }>('react-native-mmkv').disk

/** The module as a new run of the app loads it: only the disk carries over. */
function newRun(): typeof import('@/features/account/data-access/sign-in-language') {
  let loaded: typeof import('@/features/account/data-access/sign-in-language') | undefined
  jest.isolateModules(() => {
    loaded = jest.requireActual('@/features/account/data-access/sign-in-language')
  })
  if (!loaded) throw new Error('not loaded')
  return loaded
}

beforeEach(() => {
  disk().clear()
})

describe('the language picked at sign-in', () => {
  it('is read back by the next run of the app', () => {
    newRun().keepSignInLanguage('uk')

    expect(newRun().signInLanguage()).toBe('uk')
  })

  it('is nothing before a pick', () => {
    expect(newRun().signInLanguage()).toBeNull()
  })

  it('reads nothing back while a wipe of the phone runs: the store still holds the account being wiped', () => {
    newRun().keepSignInLanguage('uk')
    let wipeGuard: typeof import('@/features/account/data-access/wipe-guard') | undefined
    let run: typeof import('@/features/account/data-access/sign-in-language') | undefined
    jest.isolateModules(() => {
      wipeGuard = jest.requireActual('@/features/account/data-access/wipe-guard')
      run = jest.requireActual('@/features/account/data-access/sign-in-language')
    })

    wipeGuard?.setWipeGuard(true)
    expect(run?.signInLanguage()).toBeNull()
    wipeGuard?.setWipeGuard(false)
    expect(run?.signInLanguage()).toBe('uk')
  })

  it('keeps no code sign-in does not offer, and reads none back', () => {
    newRun().keepSignInLanguage('klingon')
    expect(disk().size).toBe(0)
    expect(newRun().signInLanguage()).toBeNull()

    disk().set('app/sign-in.language', '{broken')
    expect(newRun().signInLanguage()).toBeNull()
  })
})
