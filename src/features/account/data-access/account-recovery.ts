import { holdDeviceNotes } from '@/features/account/data-access/device-note'
import * as SecureStore from 'expo-secure-store'

import {
  peekDeviceKey,
  adoptDeviceKey,
  deviceKeyFromSeed,
  loadDeviceKey,
  rememberDeviceKeyName,
} from '@/features/account/data-access/device-key'
import { bindInbox, EdgeError } from '@/features/account/data-access/edge-account'
import {
  DevicesUnsupportedError,
  type EdgeDevice,
  listDevicesOnEdge,
  replaceRecoveryOnEdge,
  restoreOnEdge,
  revokeDevicesOnEdge,
  setRecoveryOnEdge,
} from '@/features/account/data-access/edge-devices'
import {
  bioFailure,
  dropKeyUnderFingerprint,
  dropMove,
  dropOpenRecoveryKey,
  fingerprintAvailable,
  readKeyUnderFingerprint,
  readMove,
  readOpenRecoveryKey,
  readRecoveryRecord,
  type RecoveryRecord,
  saveKeyUnderFingerprint,
  writeMove,
  writeOpenRecoveryKey,
  writeRecoveryRecord,
} from '@/features/account/data-access/recovery-store'
import { fromHex, toHex } from '@/features/account/util/ed25519'
import { newRecoveryKey, readTypedRecoveryCode } from '@/features/account/util/recovery-key-code'
import { deriveRecoveryKeys, type RecoveryKeys } from '@/features/account/util/recovery-keys'
import { appLock } from '@/features/lock/data-access/lock-store'
import { requireUnlock } from '@/features/lock/data-access/lock-gate'
import { isInboxLinked, markInboxLinked } from '@/features/messaging/data-access/inbox-binding'
import {
  makeInboxWithRecoveryKey,
  openInboxWithRecoveryKey,
  openSharedMessaging,
  signWithRecoveryKey,
} from '@/features/messaging/data-access/shared-messaging'

// The recovery key of 1.3.0: a new account's key, the move from a code of
// 1.1.1–1.2.0, a new phone by the code, revoking the other devices and replacing the key. Each flow can run
// again after a break and does only what is left: the messaging network first, then Lunko Edge, and the phone
// keeps the key open (recovery-store.ts) until both took it. Nothing here touches money.

/** What the account can do with recovery keys today. */
export type RecoveryKeyState =
  /** Lunko Edge has no recovery keys yet: the account works as in 1.2.0, with the code of its device key. */
  | 'unsupported'
  /** The account has no recovery key yet: a new account, or one of 1.1.1–1.2.0 before the move. */
  | 'none'
  /** The account has a recovery key. */
  | 'set'

/** Asks Edge, signed by this phone's device key; a phone with the key's record answers without the network. */
export async function recoveryKeyState(): Promise<RecoveryKeyState> {
  if (await readRecoveryRecord()) return 'set'
  try {
    return (await listDevicesOnEdge()).recovery ? 'set' : 'none'
  } catch (error) {
    if (error instanceof DevicesUnsupportedError) return 'unsupported'
    throw error
  }
}

/** The record the phone keeps: the key's public parts and the copy key. */
function recordOf(keys: RecoveryKeys, saved: boolean): RecoveryRecord {
  return { address: keys.identity.address, archive: toHex(keys.archive), edge: keys.edge.publicKeyHex, saved }
}

/** The key being set up on this phone: the one kept open from before a break, or a new one kept open from now. */
export async function recoveryKeyInProgress(): Promise<Uint8Array> {
  const open = await readOpenRecoveryKey()
  if (open) return open.key
  const key = newRecoveryKey()
  await writeOpenRecoveryKey({ key, replaces: null, saved: false })
  return key
}

/** A key is being set up on this phone (kept open since before a break). */
export async function openKeyExists(): Promise<boolean> {
  return (await readOpenRecoveryKey()) !== null
}

/** The person asked to keep the key being set up behind the fingerprint (the system asks for it). */
export async function saveOpenKeyUnderFingerprint(prompt: string): Promise<'ok' | 'cancelled' | 'unavailable'> {
  const open = await readOpenRecoveryKey()
  if (!open) return 'unavailable'
  const result = await saveKeyUnderFingerprint(open.key, prompt)
  if (result === 'ok') await writeOpenRecoveryKey({ ...open, saved: true })
  return result
}

/** The key is done: its record stays, the open key goes. */
async function finish(keys: RecoveryKeys, saved: boolean): Promise<void> {
  await writeRecoveryRecord(recordOf(keys, saved))
  await dropOpenRecoveryKey()
}

/**
 * A new account's recovery key (sign-up, after the @name): this phone's identity makes the inbox and the key's
 * identity becomes its recovery identity — never the other way round, or «Replace the key» would take this phone's
 * installation with the old key (recovery-inbox.ts). Edge takes the key; this phone's identity, the inbox's first,
 * and the key link the inbox to the @name. Edge without recovery keys throws `DevicesUnsupportedError`.
 */
export async function setUpNewAccountKey(handle: string): Promise<void> {
  const open = await readOpenRecoveryKey()
  if (!open) throw new Error('no recovery key is being set up on this phone')
  const keys = deriveRecoveryKeys(open.key)
  const device = await loadDeviceKey()
  const inboxId = await makeInboxWithRecoveryKey(keys.identity)
  await setRecoveryOnEdge(keys.edge, { device })
  const session = await openSharedMessaging()
  await linkInbox(handle, inboxId, keys, (text) => session.signWithIdentity(text))
  await finish(keys, open.saved)
}

/** Links the inbox to the @name on Edge with the recovery key, unless this phone saw Edge confirm it already. */
async function linkInbox(
  handle: string,
  inboxId: string,
  keys: RecoveryKeys,
  signWithIdentity: (text: string) => Promise<Uint8Array>,
): Promise<void> {
  if (await isInboxLinked(handle, inboxId)) return
  const bound = await bindInbox(handle, inboxId, signWithIdentity, keys.edge)
  if (bound.status !== 'bound') throw new DevicesUnsupportedError()
  await markInboxLinked(handle, inboxId)
}

/**
 * The move of an account of 1.1.1–1.2.0 to the key being set up. In XMTP the key's identity joins the inbox and
 * becomes its recovery identity; on Edge one call sets the key and hands the account from the key of the old code
 * to a new device key, which this phone keeps from then on: the old code stops working. A break anywhere leaves a
 * state `moveToRecoveryKey` goes on from (`hasUnfinishedMove`).
 */
export async function moveToRecoveryKey(handle: string): Promise<void> {
  const open = await readOpenRecoveryKey()
  if (!open) throw new Error('no recovery key is being set up on this phone')
  const keys = deriveRecoveryKeys(open.key)
  let move = await readMove()
  if (!move) {
    move = { messagingDone: false, next: toHex(crypto.getRandomValues(new Uint8Array(32))) }
    await writeMove(move)
  }
  const session = await openSharedMessaging()
  if (!move.messagingDone) {
    if (!session.adoptRecoveryIdentity) throw new Error('this messaging session cannot take a recovery identity')
    await session.adoptRecoveryIdentity(keys.identity)
    move = { ...move, messagingDone: true }
    await writeMove(move)
  }
  const nextSeed = fromHex(move.next)
  const next = await deviceKeyFromSeed(nextSeed)
  const held = await peekDeviceKey()
  if (held?.publicKeyHex !== next.publicKeyHex) {
    await setRecoveryOnEdge(keys.edge, { device: await loadDeviceKey(), next })
    await adoptDeviceKey(nextSeed, handle)
  }
  // An inbox Edge never linked (it could not in 1.2.0): this phone's identity is its first identity.
  await linkInbox(handle, session.inboxId, keys, (text) => session.signWithIdentity(text))
  await finish(keys, open.saved)
  await dropMove()
}

/** A move stopped by a break waits here; the screen that started it goes on with `moveToRecoveryKey`. */
export async function hasUnfinishedMove(): Promise<boolean> {
  return (await readMove()) !== null && (await readOpenRecoveryKey()) !== null
}

export type KeyRestoreResult =
  /** The account is back on this phone, in the same inbox; `others` are its other devices still active. */
  | { status: 'restored'; handle: string; others: EdgeDevice[] }
  /** The account was deleted and its @name waits in the hold: ask the @name and restore again with it. */
  | { status: 'handle_needed' }
  /** No account holds this key. */
  | { status: 'no_account' }
  /** The @name typed is not the one this key keeps in the hold. */
  | { status: 'not_held' }
  /** This phone's device key belongs to another account; it is never written over. */
  | { status: 'phone_has_name'; handle: string | null }
  /** Lunko Edge has no recovery keys yet. */
  | { status: 'unsupported' }

/** The messaging step's «the recovery key opens no inbox» (recovery-inbox.ts), told by its code across the adapter. */
function isKeyOpensNoInbox(error: unknown): boolean {
  return typeof error === 'object' && error !== null && (error as { code?: unknown }).code === 'key_opens_no_inbox'
}

/**
 * «I already have an account» with a code of 1.3.0: the key brings this phone into the account it holds on Edge,
 * then opens the same inbox in XMTP and adds this phone's identity there. An account that starts again after a
 * deletion (its @name came back from the hold) gets the key's inbox, linked to the @name by the key. A key that
 * opens no inbox brings nothing in: «no account».
 */
export async function restoreWithRecoveryKey(key: Uint8Array, handle: string | null): Promise<KeyRestoreResult> {
  const keys = deriveRecoveryKeys(key)
  const device = await loadDeviceKey()
  let answer: Awaited<ReturnType<typeof restoreOnEdge>>
  try {
    answer = await restoreOnEdge(keys.edge, device, handle)
  } catch (error) {
    if (error instanceof DevicesUnsupportedError) return { status: 'unsupported' }
    if (
      error instanceof EdgeError &&
      error.status === 409 &&
      (error.code === 'key_has_name' || error.code === 'key_listed')
    ) {
      return { handle: (await peekDeviceKey())?.handle ?? null, status: 'phone_has_name' }
    }
    throw error
  }
  if (answer.status !== 'restored') return answer
  await rememberDeviceKeyName(device.publicKeyHex, answer.handle)
  let inboxId: string
  try {
    inboxId = await openInboxWithRecoveryKey(keys.identity, answer.inboxId)
  } catch (error) {
    // The key's identity is in no inbox (its adoption broke off, for example): this phone joins nothing.
    if (isKeyOpensNoInbox(error)) return { status: 'no_account' }
    throw error
  }
  if (answer.inboxId === null)
    await linkInbox(answer.handle, inboxId, keys, (text) => signWithRecoveryKey(keys.identity, text))
  else await markInboxLinked(answer.handle, inboxId)
  await writeRecoveryRecord(recordOf(keys, false))
  // The question about the other devices is the point of a restore after a loss: a list that did not come is asked
  // once more, then the restore stops with the error, and asked again it goes through the same steps.
  const list = await listDevicesOnEdge(device).catch(() => listDevicesOnEdge(device))
  const others = list.devices.filter((item) => !item.self && item.revokedAt === null)
  return { handle: answer.handle, others, status: 'restored' }
}

/**
 * Revokes every other device of the account: in XMTP their installations and identities leave the inbox, on Edge
 * their keys stop working. Only the recovery key can. A revoked device still reads for a few seconds (W).
 */
export async function revokeAllOtherDevices(key: Uint8Array): Promise<void> {
  const keys = deriveRecoveryKeys(key)
  const session = await openSharedMessaging()
  if (!session.revokeOtherDevices) throw new Error('this messaging session cannot revoke devices')
  await session.revokeOtherDevices(keys.identity)
  const list = await listDevicesOnEdge()
  const subjects = list.devices.filter((item) => !item.self && item.revokedAt === null).map((item) => item.subject)
  if (subjects.length > 0) await revokeDevicesOnEdge(subjects, keys.edge)
  // The revoked ones may read for a few seconds more: this phone's note waits until they no longer can.
  holdDeviceNotes()
}

/**
 * Replaces the account's recovery key `from` with the key being set up (kept open with `from` until both steps
 * are done). In XMTP the new identity joins, becomes the recovery identity, and the old one leaves; on Edge the
 * old key gives way to the new one. A key that sat behind the fingerprint goes there again only on the person's yes.
 */
export async function replaceRecoveryKey(from: Uint8Array): Promise<void> {
  const open = await readOpenRecoveryKey()
  if (!open) throw new Error('no recovery key is being set up on this phone')
  if (!open.replaces) await writeOpenRecoveryKey({ ...open, replaces: from })
  const oldKeys = deriveRecoveryKeys(open.replaces ?? from)
  const keys = deriveRecoveryKeys(open.key)
  const session = await openSharedMessaging()
  if (!session.replaceRecoveryIdentity) throw new Error('this messaging session cannot replace a recovery identity')
  await session.replaceRecoveryIdentity(oldKeys.identity, keys.identity)
  await replaceRecoveryOnEdge(oldKeys.edge, keys.edge)
  if (!open.saved) await dropKeyUnderFingerprint()
  await finish(keys, open.saved)
}

/** A replace a break stopped between its two steps: the new key and the one it replaces are still open here. */
export async function hasUnfinishedReplace(): Promise<boolean> {
  return (await readOpenRecoveryKey())?.replaces != null
}

let resuming: Promise<void> | null = null

/**
 * Finishes a replace a break stopped, without the person: both keys are open on this phone until both steps are done,
 * and each step skips what is done. One run at a time; the key screen and the session start both call it.
 */
export function resumeUnfinishedReplace(): Promise<void> {
  if (resuming) return resuming
  resuming = (async () => {
    const open = await readOpenRecoveryKey()
    if (open?.replaces) await replaceRecoveryKey(open.replaces)
  })().finally(() => {
    resuming = null
  })
  return resuming
}

/** What a typed code is to this account. */
export type TypedKeyCheck = 'match' | 'other' | 'old_code' | 'bad'

/** How long the inbox's own word is waited for where the record on this phone can answer instead. */
const LIVE_RECOVERY_WAIT_MS = 5_000

/**
 * The inbox's recovery identity as the network names it now, or null offline (or before the move). With `wait`,
 * null also once that many milliseconds passed: a slow network does not hold up an action the record can answer.
 */
async function liveRecoveryAddress(wait?: number): Promise<string | null> {
  const asked = (async () => {
    const session = await openSharedMessaging().catch(() => null)
    const devices = await session?.inboxDevices?.().catch(() => null)
    return devices && !devices.recoveryIsThisPhone && devices.recoveryAddress !== '' ? devices.recoveryAddress : null
  })()
  if (wait === undefined) return asked
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), wait)
  })
  try {
    return await Promise.race([asked, late])
  } finally {
    clearTimeout(timer)
  }
}

/**
 * The address of the account's recovery identity: the inbox's own word first — another device may have replaced the
 * key since this phone wrote its record — and the record on this phone when the network is out of reach. A phone
 * without a record (one linked by QR) has only the inbox's word, and waits for it.
 */
async function accountRecoveryAddress(): Promise<string | null> {
  const record = await readRecoveryRecord()
  if (!record) return liveRecoveryAddress()
  return (await liveRecoveryAddress(LIVE_RECOVERY_WAIT_MS)) ?? record.address
}

/** A key the inbox no longer has as its recovery identity: replaced on another device. Offline, a key is not stale. */
async function isStaleKey(key: Uint8Array): Promise<boolean> {
  const live = await liveRecoveryAddress(LIVE_RECOVERY_WAIT_MS)
  return live !== null && deriveRecoveryKeys(key).identity.address !== live
}

/** «Check»: the typed code against the account's recovery key. Nothing leaves the phone but the inbox's own state. */
export async function checkTypedKey(text: string): Promise<TypedKeyCheck> {
  const result = await typedAccountKey(text)
  return 'key' in result ? 'match' : result.problem
}

/**
 * A typed code as the account's recovery key, or why not. A phone without the key's record (or with the address
 * alone, after joining by QR) keeps the whole record once it matched.
 */
export async function typedAccountKey(text: string): Promise<{ key: Uint8Array } | { problem: TypedKeyCheck }> {
  const typed = await readTypedRecoveryCode(text)
  if (typed.kind === 'bad') return { problem: 'bad' }
  if (typed.kind === 'seed') return { problem: 'old_code' }
  const keys = deriveRecoveryKeys(typed.key)
  const address = await accountRecoveryAddress()
  if (address === null || keys.identity.address !== address) return { problem: 'other' }
  const record = await readRecoveryRecord()
  // No record, the address alone (joined by QR), or the record of a key another device replaced: this key's record.
  // A replaced key behind the fingerprint leaves it.
  const replaced = record !== null && record.address !== keys.identity.address
  if (replaced && record.saved) await dropKeyUnderFingerprint()
  if (!record || record.edge === '' || replaced)
    await writeRecoveryRecord(recordOf(keys, !replaced && record?.saved === true))
  return { key: typed.key }
}

export type ProtectedKey =
  /** The key sat behind the fingerprint: the action may use it. */
  | { status: 'key'; key: Uint8Array }
  /** The person passed: the action asks for the code where it needs the key. */
  | { status: 'passed' }
  | { status: 'cancelled' }

const ACTION_BIO_SERVICE = 'lunko-action-bio'
const ACTION_BIO_KEY = 'action.bio-check'

/**
 * «Protecting actions»: the move, showing, replacing the code, revoking, linking a device and deleting the account
 * start here. The fingerprint opens a Keystore key made before — the code kept behind it, or the lock's token
 * through the lock layer — and a new fingerprint destroys that key. With neither, the system fingerprint prompt
 * alone stops only someone who does not know the phone's PIN (a known limit); without a fingerprint
 * the LUNKO PIN asks when the lock is on.
 */
export async function protectAction(prompt: string): Promise<ProtectedKey> {
  const record = await readRecoveryRecord()
  if (record?.saved) {
    const opened = await readKeyUnderFingerprint(prompt)
    // Cancelled, or a check that failed (too many wrong fingers): nothing goes on, and the key stays where it is.
    if (opened.status === 'cancelled' || opened.status === 'failed') return { status: 'cancelled' }
    if (opened.status === 'ok' && !(await isStaleKey(opened.key))) return { key: opened.key, status: 'key' }
    // The fingerprints changed or none is left (the key behind them is gone), or another device replaced the key:
    // the code is asked from now on.
    await writeRecoveryRecord({ ...record, saved: false })
    await dropKeyUnderFingerprint()
    // The person passed the fingerprint just now: the action asks for the code where it needs the key.
    if (opened.status === 'ok') return { status: 'passed' }
  }
  if (lockIsOn()) return (await requireUnlock('key')) ? { status: 'passed' } : { status: 'cancelled' }
  if (fingerprintAvailable()) {
    try {
      await SecureStore.setItemAsync(ACTION_BIO_KEY, toHex(crypto.getRandomValues(new Uint8Array(16))), {
        authenticationPrompt: prompt,
        keychainService: ACTION_BIO_SERVICE,
        requireAuthentication: true,
      })
      return { status: 'passed' }
    } catch (error) {
      // Cancelled, or a check that failed (a lockout after wrong fingers): the action does not go on. No fingerprint
      // is left on the phone after all: as on a phone without one.
      return bioFailure(error) === 'none' ? { status: 'passed' } : { status: 'cancelled' }
    }
  }
  return { status: 'passed' }
}

function lockIsOn(): boolean {
  try {
    return appLock().isOn()
  } catch {
    return false
  }
}

/** «Show» in Menu: the code behind the fingerprint, opened by the system prompt. */
export async function keyBehindFingerprint(prompt: string): Promise<Uint8Array | 'cancelled' | 'gone'> {
  const record = await readRecoveryRecord()
  if (!record?.saved) return 'gone'
  const opened = await readKeyUnderFingerprint(prompt)
  if (opened.status === 'cancelled' || opened.status === 'failed') return 'cancelled'
  // A key another device replaced is not shown as the account's.
  if (opened.status === 'ok' && !(await isStaleKey(opened.key))) return opened.key
  await writeRecoveryRecord({ ...record, saved: false })
  await dropKeyUnderFingerprint()
  return 'gone'
}

/** Puts the account's key behind the fingerprint after the fact (Menu), once the typed code matched the record. */
export async function saveAccountKeyUnderFingerprint(
  key: Uint8Array,
  prompt: string,
): Promise<'ok' | 'cancelled' | 'unavailable'> {
  const record = await readRecoveryRecord()
  if (!record) return 'unavailable'
  const result = await saveKeyUnderFingerprint(key, prompt)
  if (result === 'ok') await writeRecoveryRecord({ ...record, saved: true })
  return result
}
