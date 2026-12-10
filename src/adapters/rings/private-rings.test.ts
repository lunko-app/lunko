import { beforeEach, describe, expect, it, jest } from '@jest/globals'

// A store build links no private-rings wallet (plugins/with-pq-flag.js): then the adapter answers "unavailable"
// and never throws on its own; a development build with the module closes the practice account as before.

const mockStore = new Map<string, string>()
jest.mock('expo-secure-store', () => ({
  deleteItemAsync: async (key: string) => void mockStore.delete(key),
  getItemAsync: async (key: string) => mockStore.get(key) ?? null,
  setItemAsync: async (key: string, value: string) => void mockStore.set(key, value),
}))
jest.mock('@/core/config', () => ({ EDGE_URL: 'https://edge.test' }))

type Native = { isAvailable: () => boolean; keyDirectory: () => string; call: (request: string) => Promise<string> }
type Adapter = typeof import('./private-rings')

/** The adapter as a build loads it: with the native module, or without it (null). */
function adapterWith(native: Native | null): Adapter {
  let adapter: Adapter | undefined
  jest.isolateModules(() => {
    jest.doMock('expo', () => ({ requireOptionalNativeModule: () => native }))
    // The native module is read once, when the module loads: each case loads a fresh copy.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    adapter = require('./private-rings') as Adapter
  })
  jest.dontMock('expo')
  return adapter as Adapter
}

const SEED = 'lunko.practice.seed.v1'

describe('private rings in a build without the native module (a store build)', () => {
  beforeEach(() => mockStore.clear())

  it('says it is not in the build and refuses a command as "unavailable", creating no key', async () => {
    const { privateRings, RingsError } = adapterWith(null)
    expect(privateRings.isInBuild()).toBe(false)
    const opening = privateRings.openPractice()
    await expect(opening).rejects.toBeInstanceOf(RingsError)
    await expect(opening).rejects.toMatchObject({ code: 'unavailable' })
    expect(mockStore.has(SEED)).toBe(false)
  })

  it('forgets the practice key on account deletion without asking the module', async () => {
    mockStore.set(SEED, 'seed')
    await expect(adapterWith(null).privateRings.forget()).resolves.toBeUndefined()
    expect(mockStore.has(SEED)).toBe(false)
  })
})

describe('private rings in a development build with the module', () => {
  beforeEach(() => mockStore.clear())

  it('closes the practice account, then forgets its key', async () => {
    const call = jest.fn(async (_request: string) => JSON.stringify({ closed: true, ms: 1, ok: true }))
    mockStore.set(SEED, 'seed')
    const { privateRings } = adapterWith({ call, isAvailable: () => true, keyDirectory: () => '/keys' })
    expect(privateRings.isInBuild()).toBe(true)
    await privateRings.forget()
    expect(call).toHaveBeenCalledTimes(1)
    expect(JSON.parse(call.mock.calls[0][0])).toEqual({ account: 'practice', cmd: 'close' })
    expect(mockStore.has(SEED)).toBe(false)
  })
})
