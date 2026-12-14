import type { MessagingText } from '@/adapters/messaging/xmtp'
import { recoverIntoOutbox } from '@/features/chats/data-access/outbox'
import { parseChatLink } from '@/features/chats/util/chat-links'
import { readName } from '@/features/chats/util/display-name'
import { openSharedMessaging } from '@/features/messaging/data-access/shared-messaging'
import { sendDrafts } from '@/features/pay/data-access/pending-payments'

/**
 * Once per run of the app: the texts of mine the phone kept but the server does not have, in every
 * chat, go out again (or show as not sent). Name messages are never drawn, so they are left out.
 */
export function recoverUnsentTexts(): Promise<void> {
  return recoverIntoOutbox(openSharedMessaging, (text) => readName(text.text) === null)
}

/**
 * The server has a payment receipt of mine: the transfer's draft, which kept its signature so the
 * receipt could go out again after a restart, is done.
 */
export function forgetDraftOfDelivered(text: MessagingText): void {
  if (!text.fromMe || text.delivery || !text.peerInboxId) return
  const link = parseChatLink(text.text)
  if (link?.kind !== 'paid') return
  if (sendDrafts.get(text.peerInboxId)?.signature === link.signature) sendDrafts.clear(text.peerInboxId)
}
