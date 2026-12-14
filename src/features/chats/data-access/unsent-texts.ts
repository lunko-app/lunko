import type { MessagingText } from '@/adapters/messaging/xmtp'
import { $outbox, outboxOf, recoverIntoOutbox } from '@/features/chats/data-access/outbox'
import { parseChatLink } from '@/features/chats/util/chat-links'
import { readName } from '@/features/chats/util/display-name'
import { openSharedMessaging } from '@/features/messaging/data-access/shared-messaging'
import { sendDrafts } from '@/features/pay/data-access/pending-payments'
import { formatError } from '@/features/wallet/util/format-error'

/**
 * Once per run of the app: the texts of mine the phone kept but the server does not have, in every
 * chat, go out again (or show as not sent). Name messages are never drawn, so they are left out.
 */
export function recoverUnsentTexts(): Promise<void> {
  return recoverIntoOutbox(openSharedMessaging, (text) => readName(text.text) === null)
}

/** My receipt for the payment with this signature. */
export function isReceiptOf(signature: string) {
  return (text: MessagingText) => {
    const link = text.fromMe ? parseChatLink(text.text) : null
    return link?.kind === 'paid' && link.signature === signature
  }
}

/**
 * Sends the receipt of a confirmed payment, once. A receipt for it already in the chat, or in the
 * outbox (on its way, or not sent with "Try again"), is the receipt: nothing new goes out. One that
 * could not be kept stays in the chat as not sent and its transfer draft keeps the signature, so the
 * sheet is done with it; only a send that left nothing in the chat is a failure.
 */
export async function sendReceiptOnce(
  peerInboxId: string,
  signature: string,
  link: string,
  shown: readonly MessagingText[],
  send: (text: string) => Promise<void>,
): Promise<void> {
  const isReceipt = isReceiptOf(signature)
  const queued = () => outboxOf($outbox.get(), peerInboxId).some(isReceipt)
  if (shown.some(isReceipt) || queued()) return
  try {
    await send(link)
  } catch (error) {
    if (!queued()) throw error
    console.warn('Receipt not sent yet:', formatError(error))
  }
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
