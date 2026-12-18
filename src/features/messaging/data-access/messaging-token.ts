import type { MessagingToken } from '@/adapters/messaging/xmtp'
import { EdgeError, requestMessagingToken } from '@/features/account/data-access/edge-account'
import { isRevokedHere, isRevokedKey, noteRevokedHere } from '@/features/account/data-access/revoked-here'

/**
 * A short-lived token for the messaging server. The phone proves to Lunko Edge that it holds its
 * device key by signing a fresh challenge; Edge issues tokens only to a device key with a handle.
 * The token's subject is a hash of the public key: never the handle, a phone number or an address.
 * A revoked phone gets none: its key is not asked about again, and the refusal is noted (revoked-here.ts).
 */
export async function fetchMessagingToken(): Promise<MessagingToken> {
  if (await isRevokedHere()) throw new EdgeError(401, 'device_revoked')
  try {
    return await requestMessagingToken()
  } catch (error) {
    if (isRevokedKey(error)) await noteRevokedHere()
    throw error
  }
}
