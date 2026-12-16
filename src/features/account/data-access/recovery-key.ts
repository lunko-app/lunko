import {
  adoptDeviceKey,
  deviceKeyFromSeed,
  loadDeviceKey,
  peekDeviceKey,
  rememberDeviceKeyName,
} from '@/features/account/data-access/device-key'
import { checkHandle, claimHandle, EdgeError } from '@/features/account/data-access/edge-account'
import { decodeRecoveryCode, encodeRecoveryCode } from '@/features/account/util/recovery-code'

// The recovery key: shown after sign-up and in Menu, typed back after a reinstall or on a new phone.

/** This phone's recovery key, grouped for reading; null while the phone has no device key. */
export async function readRecoveryCode(): Promise<string | null> {
  const own = await peekDeviceKey()
  return own ? encodeRecoveryCode(own.seed) : null
}

// «I already have an account»: the @name and the recovery key bring the account back on this phone.
// The order keeps every refusal cheap and every step safe:
// 1. the code's checksum, on the phone (a typo never reaches Lunko Edge);
// 2. Edge says the name is taken — this path never claims a free name;
// 3. this phone's own key is left alone when it has a name of its own (a key from before 1.1.1 does
//    not record its name, so Edge is asked with it — on a taken name, which never claims anything);
// 4. the typed-back key, still in memory only, asks Edge for the name: only `already_yours` or
//    `key_has_name` mean the key owns an account;
// 5. then the key becomes this phone's device key. The profile is saved by the caller, and the
//    messaging keys are new: the app makes them and links the @name to the new inbox, as after sign-up.

export type RestoreResult =
  /** The key owns `handle` (the name it registered, which may differ from the one typed). */
  | { status: 'restored'; handle: string }
  /** The code has a typo: a wrong character, too short or too long, or the checksum fails. */
  | { status: 'bad_code' }
  /** No account has this @name: it is free, kept back or only looks like a taken one. */
  | { status: 'no_account' }
  /** The name is taken, but this key does not own it. */
  | { status: 'wrong_key' }
  /** This phone already holds another account's key; it is never written over. */
  | { status: 'phone_has_name'; handle: string }
  /** The account moved to a recovery key of 1.3.0: this code stopped working then. */
  | { status: 'moved' }

export async function restoreAccount(handle: string, code: string): Promise<RestoreResult> {
  const decoded = await decodeRecoveryCode(code)
  if (!decoded.ok) return { status: 'bad_code' }

  const availability = await checkHandle(handle)
  if (availability.available || availability.reason !== 'taken') return { status: 'no_account' }

  const own = await peekDeviceKey()
  const sameKey = own !== null && own.seed.every((byte, index) => byte === decoded.seed[index])
  if (own && !sameKey) {
    const named = own.handle ?? (await nameOfPhoneKey(handle))
    if (named) return { handle: named, status: 'phone_has_name' }
  }

  const candidate = await deviceKeyFromSeed(decoded.seed)
  let claim: Awaited<ReturnType<typeof claimHandle>>
  try {
    claim = await claimHandle(handle, undefined, candidate)
  } catch (error) {
    // Edge revoked this key when the account moved to its recovery key: the new key brings it back now.
    if (error instanceof EdgeError && error.status === 401 && error.code === 'device_revoked')
      return { status: 'moved' }
    throw error
  }
  if (claim.status !== 'already_yours' && claim.status !== 'key_has_name') return { status: 'wrong_key' }

  await adoptDeviceKey(decoded.seed, claim.handle)
  return { handle: claim.handle, status: 'restored' }
}

/**
 * The name of this phone's own key, when the phone did not write it down. `handle` is taken (step 2),
 * and Edge looks at the key's own name before anything else: the answer is that name or `taken`,
 * and nothing is claimed.
 */
async function nameOfPhoneKey(handle: string): Promise<string | null> {
  const phoneKey = await loadDeviceKey()
  const answer = await claimHandle(handle, undefined, phoneKey)
  if (answer.status !== 'already_yours' && answer.status !== 'key_has_name') return null
  await rememberDeviceKeyName(phoneKey.publicKeyHex, answer.handle)
  return answer.handle
}
