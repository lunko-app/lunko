import { useStore } from '@nanostores/react'
import { atom } from 'nanostores'

import { openPhoneStore } from '@/adapters/storage/phone-store'
import { peekDeviceKey } from '@/features/account/data-access/device-key'
import { EdgeError } from '@/features/account/data-access/edge-account'
import { listDevicesOnEdge } from '@/features/account/data-access/edge-devices'
import { hasRecoveryKey, readMove } from '@/features/account/data-access/recovery-store'
import { deviceSubject } from '@/features/account/util/device-subject'

// This device was revoked with the recovery key. Lunko Edge says so for its key on every signed call (`401
// device_revoked`), and a revoked key never comes back. From then on the phone asks for no messages and no alerts and
// says so on its screens; what is already on it stays. The mark names the key: a phone signed in again has a new one.

const STORE_ID = 'lunko-chats'
const SLOT = 'device.revoked'
/** Coming to the front asks Edge at most this often. */
const ASK_EVERY_MS = 60_000

export const $revokedHere = atom(false)
const listeners = new Set<() => void>()

async function ownSubject(): Promise<string | null> {
  const key = await peekDeviceKey()
  return key ? deviceSubject(key.publicKeyHex) : null
}

/** Whether this phone's own key is known to be revoked; reads the mark an earlier run left. */
export async function isRevokedHere(): Promise<boolean> {
  const subject = await ownSubject()
  let marked: string | undefined
  try {
    marked = openPhoneStore(STORE_ID).getString(SLOT)
  } catch {
    // The store does not open now: Edge is asked as usual.
  }
  const revoked = subject !== null && marked === subject
  $revokedHere.set(revoked)
  return revoked
}

/** Edge refused this phone's own key as revoked: written down, and everyone who works with the network stops. */
export async function noteRevokedHere(): Promise<void> {
  if ($revokedHere.get()) return
  const subject = await ownSubject()
  // The move from a code of 1.1.1–1.2.0 revokes this phone's old key itself and gives it the next one.
  if (subject === null || (await readMove()) !== null) return
  try {
    openPhoneStore(STORE_ID).set(SLOT, subject)
  } catch {
    // Not kept: the next start hears it from Edge again.
  }
  $revokedHere.set(true)
  for (const listener of listeners) listener()
}

/** Calls back once this phone turns out to be revoked. */
export function onRevokedHere(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** The refusal Edge gives a revoked key. Only an answer to this phone's own key may be noted as its revoke. */
export function isRevokedKey(error: unknown): boolean {
  return error instanceof EdgeError && error.status === 401 && error.code === 'device_revoked'
}

let askedAt = 0

/** At start and on coming back: is this phone still the account's? Only an account with a recovery key has others. */
export async function checkStillOurs(now: number = Date.now()): Promise<void> {
  if ((await isRevokedHere()) || Math.abs(now - askedAt) < ASK_EVERY_MS || !(await hasRecoveryKey())) return
  askedAt = now
  try {
    await listDevicesOnEdge()
  } catch (error) {
    if (isRevokedKey(error)) await noteRevokedHere()
    // Anything else says nothing about this phone.
    else askedAt = 0
  }
}

export function useRevokedHere(): boolean {
  return useStore($revokedHere)
}
