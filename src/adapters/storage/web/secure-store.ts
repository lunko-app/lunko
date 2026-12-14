// `expo-secure-store` for the web build (metro.config.js resolves the package here on the web only).
// The package's own web version is empty, so every call would throw; this one keeps each value in
// SecureKV: the desktop shell seals it with Windows DPAPI for the signed-in Windows account.
// The synchronous calls stay unavailable: the system store answers asynchronously.

import { platformSecureKV } from '../local-store'
import { assertSecureKey } from '../port'

export type KeychainAccessibilityConstant = number

// The phone's keychain classes mean nothing on a computer; they are accepted and ignored.
export const AFTER_FIRST_UNLOCK: KeychainAccessibilityConstant = 0
export const AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY: KeychainAccessibilityConstant = 1
export const ALWAYS: KeychainAccessibilityConstant = 2
export const WHEN_PASSCODE_SET_THIS_DEVICE_ONLY: KeychainAccessibilityConstant = 3
export const ALWAYS_THIS_DEVICE_ONLY: KeychainAccessibilityConstant = 4
export const WHEN_UNLOCKED: KeychainAccessibilityConstant = 5
export const WHEN_UNLOCKED_THIS_DEVICE_ONLY: KeychainAccessibilityConstant = 6

export type SecureStoreOptions = {
  keychainService?: string
  requireAuthentication?: boolean
  requireConfirmation?: boolean
  authenticationPrompt?: string
  keychainAccessible?: KeychainAccessibilityConstant
  accessGroup?: string
}

/** A key of another keychain service stays apart from the default one, as on the phone. */
function slotOf(key: string, options?: SecureStoreOptions): string {
  assertSecureKey(key)
  const service = options?.keychainService
  if (!service) return key
  const slot = `${service}.${key}`
  assertSecureKey(slot)
  return slot
}

function refuseAuthentication(options?: SecureStoreOptions): void {
  // A value that needs a fingerprint on the phone is never kept without one here.
  if (options?.requireAuthentication) throw new Error('This value needs the phone: the computer cannot keep it.')
}

export async function isAvailableAsync(): Promise<boolean> {
  return true
}

export async function getItemAsync(key: string, options?: SecureStoreOptions): Promise<string | null> {
  refuseAuthentication(options)
  return platformSecureKV().getItem(slotOf(key, options))
}

export async function setItemAsync(key: string, value: string, options?: SecureStoreOptions): Promise<void> {
  refuseAuthentication(options)
  if (typeof value !== 'string') throw new TypeError('SecureStore keeps strings only.')
  await platformSecureKV().setItem(slotOf(key, options), value)
}

export async function deleteItemAsync(key: string, options?: SecureStoreOptions): Promise<void> {
  await platformSecureKV().deleteItem(slotOf(key, options))
}

export function getItem(): string | null {
  throw new Error('SecureStore.getItem is not available in the web build: use getItemAsync.')
}

export function setItem(): void {
  throw new Error('SecureStore.setItem is not available in the web build: use setItemAsync.')
}

export function canUseBiometricAuthentication(): boolean {
  return false
}
