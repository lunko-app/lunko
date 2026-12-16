import { MIA_INBOX, MIA_INBOXES, XMTP_TEST_BOT } from '@/core/config'
import { $account } from '@/features/account/data-access/account-store'
import { FOUND_CODE, helloLink } from '@/features/chats/util/invite'

/**
 * What goes first to a person who has a new device the chat does not hold yet, before a text kept on this phone
 * (src/adapters/messaging/new-devices.ts): the hello of a search, with this account's @name. It brings the device
 * into the chat, and a phone back with its recovery key, which knows nobody, checks the @name with Lunko Edge and
 * shows the request with it. The hello shows nothing in a chat or a list, and never accepts a chat on its own.
 * A bot is our server and gets no @name; without an account there is none to give. Null: the adapter sends a read
 * receipt instead, which brings the device in all the same.
 */
export function newDeviceHello(peerInboxId: string): string | null {
  if (peerInboxId === MIA_INBOX || peerInboxId === XMTP_TEST_BOT || MIA_INBOXES?.has(peerInboxId)) return null
  const account = $account.get()
  if (account.status !== 'ready') return null
  return helloLink({ code: FOUND_CODE, handle: account.profile.handle })
}
