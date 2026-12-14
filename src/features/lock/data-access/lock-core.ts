// The app lock's state, independent of the phone so tests can run it in memory.
//
// In the secure store, all present for as long as the lock is on, so the files never tell what is set:
// - `lock.salt` — the salt both tags share;
// - `lock.pin` — the tag of the PIN;
// - `lock.duress` — the tag of the duress PIN, or a random tag while none is set;
// - `lock.meta` — whether a duress PIN is set, whether the recovery key was checked, the fingerprint token.
// In the open store `lunko-lock`, with no personal data: wrong tries in a row and the pause, when to lock
// after leaving, whether the fingerprint is on and whether the lock was offered.

import { fromHex, toHex } from '@/features/account/util/ed25519'
import {
  type AttemptState,
  type BootClock,
  carryOverBoot,
  NO_ATTEMPTS,
  pauseLeft,
  recordWrong,
  triesLeft,
} from '@/features/lock/util/attempts'
import { isPinShape, isTooClose, isTooSimple } from '@/features/lock/util/pin-rules'
import { type DeriveTag, matchPin, SALT_BYTES, TAG_BYTES } from '@/features/lock/util/pin-verifier'

export const LOCK_STORE_ID = 'lunko-lock'

export const SECURE_KEYS = Object.freeze({
  duress: 'lock.duress',
  meta: 'lock.meta',
  pin: 'lock.pin',
  salt: 'lock.salt',
})

const PREF = Object.freeze({
  attempts: 'attempts',
  autoLock: 'auto-lock',
  bio: 'bio',
  leftAt: 'left-at',
  offered: 'offered',
})

export type AutoLock = 'now' | '1m' | '15m'
export const AUTO_LOCK_MS: Readonly<Record<AutoLock, number>> = Object.freeze({
  '15m': 15 * 60_000,
  '1m': 60_000,
  now: 0,
})
export const DEFAULT_AUTO_LOCK: AutoLock = '1m'

export interface LockMeta {
  duress: boolean
  keyChecked: boolean
  /** The fingerprint token the fingerprint-locked entry must give back; null while the fingerprint is off. */
  bio: string | null
}

const NO_META: LockMeta = Object.freeze({ bio: null, duress: false, keyChecked: false })

export interface SecureCells {
  get(key: string): string | null
  set(key: string, value: string): Promise<void>
  remove(key: string): Promise<void>
}

export interface PrefCells {
  getString(key: string): string | undefined
  set(key: string, value: string): void
  remove(key: string): void
}

export interface LockDeps {
  secure: SecureCells
  prefs: PrefCells
  clock(): BootClock
  derive: DeriveTag
  random(bytes: number): Uint8Array
}

export type TryResult =
  | { kind: 'pin' }
  | { kind: 'duress' }
  | { kind: 'wrong'; triesLeft: number; pauseMs: number }
  | { kind: 'paused'; pauseMs: number }

export class PinRefused extends Error {
  readonly reason: 'shape' | 'tooSimple' | 'tooClose' | 'noLock'
  constructor(reason: 'shape' | 'tooSimple' | 'tooClose' | 'noLock') {
    super(`PIN refused: ${reason}`)
    this.name = 'PinRefused'
    this.reason = reason
  }
}

export function createLockCore(deps: LockDeps) {
  const { secure, prefs } = deps

  function readMeta(): LockMeta {
    const raw = secure.get(SECURE_KEYS.meta)
    if (!raw) return NO_META
    try {
      const parsed = JSON.parse(raw) as Partial<LockMeta>
      return {
        bio: typeof parsed.bio === 'string' ? parsed.bio : null,
        duress: parsed.duress === true,
        keyChecked: parsed.keyChecked === true,
      }
    } catch {
      return NO_META
    }
  }

  async function writeMeta(change: Partial<LockMeta>): Promise<void> {
    await secure.set(SECURE_KEYS.meta, JSON.stringify({ ...readMeta(), ...change }))
  }

  function readAttempts(): AttemptState {
    const raw = prefs.getString(PREF.attempts)
    if (!raw) return NO_ATTEMPTS
    try {
      const parsed = JSON.parse(raw) as Partial<AttemptState>
      const numbers = [parsed.failures, parsed.pauseMs, parsed.pauseEnd, parsed.pauseBoot]
      if (!numbers.every((value) => typeof value === 'number' && Number.isFinite(value))) return NO_ATTEMPTS
      return parsed as AttemptState
    } catch {
      return NO_ATTEMPTS
    }
  }

  function writeAttempts(state: AttemptState): void {
    prefs.set(PREF.attempts, JSON.stringify(state))
  }

  function randomTag(): string {
    return toHex(deps.random(TAG_BYTES))
  }

  function checkNewPin(pin: string): void {
    if (!isPinShape(pin)) throw new PinRefused('shape')
    if (isTooSimple(pin)) throw new PinRefused('tooSimple')
  }

  function salt(): Uint8Array {
    const raw = secure.get(SECURE_KEYS.salt)
    if (!raw) throw new PinRefused('noLock')
    return fromHex(raw)
  }

  return {
    isOn(): boolean {
      return secure.get(SECURE_KEYS.pin) !== null
    },

    meta: readMeta,

    /** Turns the lock on with a new PIN. The duress tag starts random. */
    async create(pin: string): Promise<void> {
      checkNewPin(pin)
      const fresh = deps.random(SALT_BYTES)
      await secure.set(SECURE_KEYS.salt, toHex(fresh))
      await secure.set(SECURE_KEYS.duress, randomTag())
      await secure.set(SECURE_KEYS.meta, JSON.stringify(NO_META))
      await secure.set(SECURE_KEYS.pin, toHex(await deps.derive(pin, fresh)))
      writeAttempts(NO_ATTEMPTS)
    },

    /**
     * One try at a PIN pad. The wrong try is written before the PIN is derived, so killing the app during
     * the check still counts it; a right PIN clears the count.
     */
    async tryPin(pin: string): Promise<TryResult> {
      const now = deps.clock()
      const current = carryOverBoot(readAttempts(), now)
      const waiting = pauseLeft(current, now)
      if (waiting > 0) {
        writeAttempts(current)
        return { kind: 'paused', pauseMs: waiting }
      }
      const counted = recordWrong(current, now)
      writeAttempts(counted)
      const pinTag = secure.get(SECURE_KEYS.pin)
      const duressTag = secure.get(SECURE_KEYS.duress)
      if (!pinTag || !duressTag) throw new PinRefused('noLock')
      const match = await matchPin(pin, { duress: fromHex(duressTag), pin: fromHex(pinTag), salt: salt() }, deps.derive)
      if (match !== 'wrong') {
        writeAttempts(NO_ATTEMPTS)
        return { kind: match }
      }
      return { kind: 'wrong', pauseMs: pauseLeft(counted, now), triesLeft: triesLeft(counted) }
    },

    /** Milliseconds until the PIN pad opens again. */
    pauseLeft(): number {
      const now = deps.clock()
      return pauseLeft(readAttempts(), now)
    },

    /** Tries left before the first pause. */
    triesLeft(): number {
      return triesLeft(readAttempts())
    },

    /**
     * A new PIN under the same salt. The duress PIN turns off: its tag becomes random first, then the PIN tag
     * is written, so a cut-off write never leaves the old duress PIN beside the new PIN.
     */
    async changePin(pin: string): Promise<{ duressTurnedOff: boolean }> {
      checkNewPin(pin)
      const hadDuress = readMeta().duress
      await secure.set(SECURE_KEYS.duress, randomTag())
      await writeMeta({ duress: false })
      await secure.set(SECURE_KEYS.pin, toHex(await deps.derive(pin, salt())))
      return { duressTurnedOff: hadDuress }
    },

    /** Sets the duress PIN; `pin` is the PIN the person has just entered, to keep the two apart. */
    async setDuress(duress: string, pin: string): Promise<void> {
      if (!isPinShape(duress)) throw new PinRefused('shape')
      if (isTooClose(duress, pin)) throw new PinRefused('tooClose')
      if (isTooSimple(duress)) throw new PinRefused('tooSimple')
      await secure.set(SECURE_KEYS.duress, toHex(await deps.derive(duress, salt())))
      await writeMeta({ duress: true })
    },

    async removeDuress(): Promise<void> {
      await secure.set(SECURE_KEYS.duress, randomTag())
      await writeMeta({ duress: false })
    },

    async markKeyChecked(): Promise<void> {
      await writeMeta({ keyChecked: true })
    },

    /** Turns the lock off: every lock entry goes, the duress PIN with it. */
    async turnOff(): Promise<void> {
      for (const key of Object.values(SECURE_KEYS)) await secure.remove(key)
      for (const key of [PREF.attempts, PREF.bio, PREF.leftAt]) prefs.remove(key)
    },

    autoLock(): AutoLock {
      const value = prefs.getString(PREF.autoLock)
      return value === 'now' || value === '1m' || value === '15m' ? value : DEFAULT_AUTO_LOCK
    },

    setAutoLock(value: AutoLock): void {
      prefs.set(PREF.autoLock, value)
    },

    bioOn(): boolean {
      return prefs.getString(PREF.bio) === '1'
    },

    /** Turns the fingerprint on with the token just written behind it, or off with null. */
    async setBio(token: string | null): Promise<void> {
      await writeMeta({ bio: token })
      if (token) prefs.set(PREF.bio, '1')
      else prefs.remove(PREF.bio)
    },

    wasOffered(): boolean {
      return prefs.getString(PREF.offered) === '1'
    },

    markOffered(): void {
      prefs.set(PREF.offered, '1')
    },

    /** Notes when the app went to the background, on the boot clock. */
    noteLeft(): void {
      const now = deps.clock()
      prefs.set(PREF.leftAt, JSON.stringify(now))
    },

    /** Whether coming back to the app needs the lock again, by the time chosen in the settings. */
    lockedOnReturn(): boolean {
      const raw = prefs.getString(PREF.leftAt)
      if (!raw) return true
      try {
        const left = JSON.parse(raw) as BootClock
        const now = deps.clock()
        if (left.boot !== now.boot || now.elapsed < left.elapsed) return true
        return now.elapsed - left.elapsed >= AUTO_LOCK_MS[this.autoLock()]
      } catch {
        return true
      }
    },
  }
}

export type LockCore = ReturnType<typeof createLockCore>
