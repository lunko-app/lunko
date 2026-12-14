// Unlocking with a fingerprint. A random token sits in the secure store under a Keystore key that only the
// system fingerprint prompt (strong class, with a crypto object) can open; the lock keeps its own copy in the
// encrypted lock meta. A changed set of fingerprints destroys that key, the read gives nothing back, and the
// person enters the PIN, after which a new token is written. A fingerprint never wipes anything.

import * as SecureStore from 'expo-secure-store'

import { toHex } from '@/features/account/util/ed25519'
import { appLock } from '@/features/lock/data-access/lock-store'
import { sameBytesConstantTime } from '@/features/lock/util/pin-verifier'

export const BIO_SERVICE = 'lunko-lock-bio'
const BIO_KEY = 'lock.bio-token'

export type BioResult = 'ok' | 'cancelled' | 'changed' | 'unavailable'

function options(prompt: string): SecureStore.SecureStoreOptions {
  return { authenticationPrompt: prompt, keychainService: BIO_SERVICE, requireAuthentication: true }
}

/** What a failed prompt means for the person: they chose the PIN, or the fingerprint cannot be used now. */
export function bioFailure(error: unknown): 'cancelled' | 'unavailable' {
  const message = error instanceof Error ? error.message : String(error)
  return /canceled|cancelled/i.test(message) ? 'cancelled' : 'unavailable'
}

/** A strong-class fingerprint is enrolled on this phone. */
export function bioAvailable(): boolean {
  try {
    return SecureStore.canUseBiometricAuthentication()
  } catch {
    return false
  }
}

/** Writes a new token behind the fingerprint (the system asks for it) and turns the fingerprint on. */
export async function enrollBio(prompt: string): Promise<BioResult> {
  const token = toHex(globalThis.crypto.getRandomValues(new Uint8Array(32)))
  try {
    await SecureStore.setItemAsync(BIO_KEY, token, options(prompt))
  } catch (error) {
    return bioFailure(error)
  }
  await appLock().setBio(token)
  return 'ok'
}

/** Opens the lock with the fingerprint, if the token behind it is still the lock's own. */
export async function unlockWithBio(prompt: string): Promise<BioResult> {
  const expected = appLock().meta().bio
  if (!expected) return 'changed'
  let value: string | null
  try {
    value = await SecureStore.getItemAsync(BIO_KEY, options(prompt))
  } catch (error) {
    return bioFailure(error)
  }
  if (value === null) return 'changed'
  const encoder = new TextEncoder()
  return sameBytesConstantTime(encoder.encode(value), encoder.encode(expected)) ? 'ok' : 'changed'
}

/** Turns the fingerprint off and removes its token. */
export async function dropBio(): Promise<void> {
  await SecureStore.deleteItemAsync(BIO_KEY, { keychainService: BIO_SERVICE }).catch(() => undefined)
  await appLock().setBio(null)
}
