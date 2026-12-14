import { describe, expect, it } from '@jest/globals'
import { randomBytes, scrypt } from 'node:crypto'

import { createLockCore, PinRefused, SECURE_KEYS, type LockDeps } from './lock-core'
import { SCRYPT_PARAMS, TAG_BYTES } from '@/features/lock/util/pin-verifier'

function memoryDeps(start = { boot: 3, elapsed: 1_000 }) {
  const secure = new Map<string, string>()
  const prefs = new Map<string, string>()
  const clock = { ...start }
  const deps: LockDeps = {
    clock: () => ({ ...clock }),
    derive: (pin, salt) =>
      new Promise((resolve, reject) =>
        scrypt(pin, salt, TAG_BYTES, { ...SCRYPT_PARAMS, N: 2 ** 10 }, (error, key) =>
          error ? reject(error) : resolve(new Uint8Array(key)),
        ),
      ),
    prefs: {
      getString: (key) => prefs.get(key),
      remove: (key) => void prefs.delete(key),
      set: (key, value) => void prefs.set(key, value),
    },
    random: (bytes) => new Uint8Array(randomBytes(bytes)),
    secure: {
      get: (key) => secure.get(key) ?? null,
      remove: async (key) => void secure.delete(key),
      set: async (key, value) => void secure.set(key, value),
    },
  }
  return { clock, deps, prefs, secure }
}

describe('turning the lock on', () => {
  it('keeps the salt, both tags and the meta, all present from the start', async () => {
    const { deps, secure } = memoryDeps()
    const lock = createLockCore(deps)
    expect(lock.isOn()).toBe(false)
    await lock.create('480913')
    expect(lock.isOn()).toBe(true)
    expect([...secure.keys()].sort()).toEqual(Object.values(SECURE_KEYS).sort())
    expect(lock.meta()).toEqual({ bio: null, duress: false, keyChecked: false })
  })

  it('refuses an easy PIN and a PIN that is not six digits', async () => {
    const lock = createLockCore(memoryDeps().deps)
    await expect(lock.create('123456')).rejects.toMatchObject({ reason: 'tooSimple' })
    await expect(lock.create('48091')).rejects.toBeInstanceOf(PinRefused)
  })
})

describe('a try at the PIN pad', () => {
  it('opens with the PIN, wipes with the duress PIN and counts wrong tries', async () => {
    const { deps } = memoryDeps()
    const lock = createLockCore(deps)
    await lock.create('480913')
    await lock.setDuress('319084', '480913')
    await expect(lock.tryPin('480913')).resolves.toEqual({ kind: 'pin' })
    await expect(lock.tryPin('319084')).resolves.toEqual({ kind: 'duress' })
    await expect(lock.tryPin('111111')).resolves.toEqual({ kind: 'wrong', pauseMs: 0, triesLeft: 4 })
  })

  it('pauses after five wrong tries and holds the pad until the boot clock passes the pause', async () => {
    const { clock, deps } = memoryDeps()
    const lock = createLockCore(deps)
    await lock.create('480913')
    for (let index = 0; index < 4; index += 1) await lock.tryPin('000001')
    await expect(lock.tryPin('000001')).resolves.toEqual({ kind: 'wrong', pauseMs: 30_000, triesLeft: 0 })
    await expect(lock.tryPin('480913')).resolves.toEqual({ kind: 'paused', pauseMs: 30_000 })
    clock.elapsed += 30_000
    await expect(lock.tryPin('480913')).resolves.toEqual({ kind: 'pin' })
    expect(lock.triesLeft()).toBe(5)
  })

  it('counts the try before deriving, so a try cut off midway still counts', async () => {
    const { deps, prefs } = memoryDeps()
    const lock = createLockCore({ ...deps, derive: () => new Promise(() => undefined) })
    await createLockCore(deps).create('480913')
    void lock.tryPin('480913')
    await Promise.resolve()
    expect(JSON.parse(prefs.get('attempts') ?? '{}')).toMatchObject({ failures: 1 })
  })

  it('starts a pause again after a reboot instead of letting it lapse', async () => {
    const { clock, deps } = memoryDeps()
    const lock = createLockCore(deps)
    await lock.create('480913')
    for (let index = 0; index < 5; index += 1) await lock.tryPin('000001')
    clock.boot += 1
    clock.elapsed = 500
    expect(lock.pauseLeft()).toBe(30_000)
  })
})

describe('the duress PIN', () => {
  it('refuses a duress PIN close to the PIN or easy to guess', async () => {
    const lock = createLockCore(memoryDeps().deps)
    await lock.create('480913')
    await expect(lock.setDuress('480914', '480913')).rejects.toMatchObject({ reason: 'tooClose' })
    await expect(lock.setDuress('999999', '480913')).rejects.toMatchObject({ reason: 'tooSimple' })
    expect(lock.meta().duress).toBe(false)
  })

  it('turns off when the PIN changes, and the old duress PIN no longer wipes', async () => {
    const lock = createLockCore(memoryDeps().deps)
    await lock.create('480913')
    await lock.setDuress('319084', '480913')
    await expect(lock.changePin('572046')).resolves.toEqual({ duressTurnedOff: true })
    expect(lock.meta().duress).toBe(false)
    await expect(lock.tryPin('319084')).resolves.toMatchObject({ kind: 'wrong' })
    await expect(lock.tryPin('572046')).resolves.toEqual({ kind: 'pin' })
  })

  it('keeps the duress entry when turned off, with a random tag in it', async () => {
    const { deps, secure } = memoryDeps()
    const lock = createLockCore(deps)
    await lock.create('480913')
    await lock.setDuress('319084', '480913')
    const before = secure.get(SECURE_KEYS.duress)
    await lock.removeDuress()
    expect(secure.get(SECURE_KEYS.duress)).toMatch(/^[0-9a-f]{64}$/)
    expect(secure.get(SECURE_KEYS.duress)).not.toBe(before)
    await expect(lock.tryPin('319084')).resolves.toMatchObject({ kind: 'wrong' })
  })
})

describe('turning the lock off and locking on return', () => {
  it('removes every lock entry', async () => {
    const { deps, secure } = memoryDeps()
    const lock = createLockCore(deps)
    await lock.create('480913')
    await lock.turnOff()
    expect(secure.size).toBe(0)
    expect(lock.isOn()).toBe(false)
  })

  it('locks again after the chosen time away, after a reboot and on a fresh start', () => {
    const { clock, deps } = memoryDeps()
    const lock = createLockCore(deps)
    expect(lock.lockedOnReturn()).toBe(true)
    lock.noteLeft()
    clock.elapsed += 30_000
    expect(lock.lockedOnReturn()).toBe(false)
    clock.elapsed += 30_000
    expect(lock.lockedOnReturn()).toBe(true)
    lock.setAutoLock('now')
    lock.noteLeft()
    expect(lock.lockedOnReturn()).toBe(true)
    lock.setAutoLock('15m')
    lock.noteLeft()
    clock.boot += 1
    expect(lock.lockedOnReturn()).toBe(true)
  })
})
