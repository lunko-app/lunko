import * as SecureStore from 'expo-secure-store'

import { assertNotWiping } from '@/features/account/data-access/wipe-guard'
import { fromHex, toHex } from '@/features/account/util/ed25519'
import { RECOVERY_KEY_BYTES } from '@/features/account/util/recovery-key-code'

// What this phone keeps about the account's recovery key (from 1.3.0). Never the code itself once the
// person has it, except behind the fingerprint when they chose so:
// - the record: the recovery key's public key for Lunko Edge and its identity's address (to know the
//   account has a recovery key, and to check a typed code), and the copy key, which only the code gives;
// - while a new key is set up: the key itself, until the person confirmed writing it down and the
//   messaging network and Edge took it (`open`); the move from a code of 1.1.1–1.2.0 keeps the seed of
//   the device key that takes over, and whether the messaging step is done;
// - behind the fingerprint, if the person chose: the key, under a Keystore key that only the system
//   fingerprint prompt (strong class, with a crypto object) opens and that a new fingerprint destroys.

const RECORD_KEY = 'account.recovery'
const OPEN_KEY = 'account.recovery-open'
const MOVE_KEY = 'account.recovery-move'
const BIO_KEY = 'account.recovery-bio'
export const RECOVERY_BIO_SERVICE = 'lunko-recovery-bio'
const OPTIONS: SecureStore.SecureStoreOptions = { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY }

export interface RecoveryRecord {
  /** The recovery key's public key for Edge, 64 hex; empty on a device that joined by QR (it never saw the key). */
  readonly edge: string
  /** The address of its messaging identity, lower case with 0x. */
  readonly address: string
  /** The copy key, 64 hex; empty on a device that joined by QR. */
  readonly archive: string
  /** The key sits behind the fingerprint on this phone. */
  readonly saved: boolean
}

const isHex = (value: unknown, length: number): value is string =>
  typeof value === 'string' && new RegExp(`^[0-9a-f]{${length}}$`).test(value)

export async function readRecoveryRecord(): Promise<RecoveryRecord | null> {
  try {
    const value = JSON.parse(
      (await SecureStore.getItemAsync(RECORD_KEY, OPTIONS)) ?? 'null',
    ) as Partial<RecoveryRecord> | null
    // Both keys, or neither (a device that joined by QR knows only the address).
    const joined = value?.edge === '' && value.archive === ''
    if (!value || (!joined && (!isHex(value.edge, 64) || !isHex(value.archive, 64)))) return null
    if (typeof value.address !== 'string' || !/^0x[0-9a-f]{40}$/.test(value.address)) return null
    return { address: value.address, archive: value.archive ?? '', edge: value.edge ?? '', saved: value.saved === true }
  } catch {
    return null
  }
}

export async function writeRecoveryRecord(record: RecoveryRecord): Promise<void> {
  assertNotWiping()
  await SecureStore.setItemAsync(RECORD_KEY, JSON.stringify({ v: 1, ...record }), OPTIONS)
}

/** The account has a recovery key: this phone holds its record. */
export async function hasRecoveryKey(): Promise<boolean> {
  return (await readRecoveryRecord()) !== null
}

export interface OpenRecoveryKey {
  /** The recovery key being set up, 16 bytes. */
  readonly key: Uint8Array
  /** The person put it behind the fingerprint already. */
  readonly saved: boolean
  /** While a replace runs: the key it replaces, kept open until both steps are done. */
  readonly replaces: Uint8Array | null
}

export async function readOpenRecoveryKey(): Promise<OpenRecoveryKey | null> {
  try {
    const value = JSON.parse((await SecureStore.getItemAsync(OPEN_KEY, OPTIONS)) ?? 'null') as {
      key?: unknown
      saved?: unknown
      replaces?: unknown
    } | null
    if (!value || !isHex(value.key, RECOVERY_KEY_BYTES * 2)) return null
    const replaces = isHex(value.replaces, RECOVERY_KEY_BYTES * 2) ? fromHex(value.replaces) : null
    return { key: fromHex(value.key), replaces, saved: value.saved === true }
  } catch {
    return null
  }
}

export async function writeOpenRecoveryKey(open: OpenRecoveryKey): Promise<void> {
  assertNotWiping()
  const value = {
    key: toHex(open.key),
    saved: open.saved,
    v: 1,
    ...(open.replaces ? { replaces: toHex(open.replaces) } : {}),
  }
  await SecureStore.setItemAsync(OPEN_KEY, JSON.stringify(value), OPTIONS)
}

export async function dropOpenRecoveryKey(): Promise<void> {
  await SecureStore.deleteItemAsync(OPEN_KEY, OPTIONS)
}

export interface MoveState {
  /** The seed of the device key that takes over from the key of the old code, 64 hex. */
  readonly next: string
  /** The recovery key's identity is the inbox's recovery identity already. */
  readonly messagingDone: boolean
}

export async function readMove(): Promise<MoveState | null> {
  try {
    const value = JSON.parse((await SecureStore.getItemAsync(MOVE_KEY, OPTIONS)) ?? 'null') as Partial<MoveState> | null
    if (!value || !isHex(value.next, 64)) return null
    return { messagingDone: value.messagingDone === true, next: value.next }
  } catch {
    return null
  }
}

export async function writeMove(move: MoveState): Promise<void> {
  assertNotWiping()
  await SecureStore.setItemAsync(MOVE_KEY, JSON.stringify({ v: 1, ...move }), OPTIONS)
}

export async function dropMove(): Promise<void> {
  await SecureStore.deleteItemAsync(MOVE_KEY, OPTIONS)
}

export type FingerprintResult = 'ok' | 'cancelled' | 'unavailable'

function bioOptions(prompt: string): SecureStore.SecureStoreOptions {
  return { authenticationPrompt: prompt, keychainService: RECOVERY_BIO_SERVICE, requireAuthentication: true }
}

/**
 * Why the system prompt did not open the key: the person cancelled or let it time out; no fingerprint (or sensor) is
 * left on the phone, or the key behind it cannot be read any more (`none`: that key is gone for good); or the check
 * failed — too many wrong fingers (lockout), a busy sensor, anything else — which never counts as a pass and never
 * loses a key (`failed`). The texts are expo-secure-store's.
 */
export function bioFailure(error: unknown): 'cancelled' | 'none' | 'failed' {
  const message = error instanceof Error ? error.message : String(error)
  if (/canceled|cancelled|timeout/i.test(message)) return 'cancelled'
  const gone =
    /no biometrics (are currently )?enrolled|hardware not present|no hardware available|authentication is unsupported|could not decrypt/i
  return gone.test(message) ? 'none' : 'failed'
}

/** A strong-class fingerprint is enrolled on this phone. */
export function fingerprintAvailable(): boolean {
  try {
    return SecureStore.canUseBiometricAuthentication()
  } catch {
    return false
  }
}

/** Puts the key behind the fingerprint (the system asks for it). */
export async function saveKeyUnderFingerprint(key: Uint8Array, prompt: string): Promise<FingerprintResult> {
  assertNotWiping()
  try {
    await SecureStore.setItemAsync(BIO_KEY, toHex(key), bioOptions(prompt))
    return 'ok'
  } catch (error) {
    return bioFailure(error) === 'cancelled' ? 'cancelled' : 'unavailable'
  }
}

export type FingerprintKey =
  | { status: 'ok'; key: Uint8Array }
  /** The fingerprints changed since: the key behind them is gone, the code is asked instead. */
  | { status: 'changed' }
  | { status: 'cancelled' }
  /** No fingerprint is left on the phone: the key behind it is gone too. */
  | { status: 'none' }
  /** The check failed (lockout, busy sensor): the key stays, the action does not go on. */
  | { status: 'failed' }

/** The key behind the fingerprint, opened by the system prompt. */
export async function readKeyUnderFingerprint(prompt: string): Promise<FingerprintKey> {
  let value: string | null
  try {
    value = await SecureStore.getItemAsync(BIO_KEY, bioOptions(prompt))
  } catch (error) {
    return { status: bioFailure(error) }
  }
  return isHex(value, RECOVERY_KEY_BYTES * 2) ? { key: fromHex(value), status: 'ok' } : { status: 'changed' }
}

export async function dropKeyUnderFingerprint(): Promise<void> {
  await SecureStore.deleteItemAsync(BIO_KEY, { keychainService: RECOVERY_BIO_SERVICE }).catch(() => undefined)
}

/** Account deletion and the wipe of this phone: everything about the recovery key leaves the phone. */
export async function forgetRecovery(): Promise<void> {
  await Promise.all([
    SecureStore.deleteItemAsync(RECORD_KEY, OPTIONS),
    dropOpenRecoveryKey(),
    dropMove(),
    dropKeyUnderFingerprint(),
  ])
}
