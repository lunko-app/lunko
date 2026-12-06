import type { MessagingToken } from '@/adapters/messaging/xmtp'
import { requestMessagingToken } from '@/features/account/data-access/edge-account'

/**
 * A short-lived token for the messaging server. The phone proves to Lunko Edge that it holds its
 * device key by signing a fresh challenge; Edge issues tokens only to a device key with a handle.
 * The token's subject is a hash of the public key: never the handle, a phone number or an address.
 */
export function fetchMessagingToken(): Promise<MessagingToken> {
  return requestMessagingToken()
}
