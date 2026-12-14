import type { ChatsCopy } from '@/features/chats/chats-copy'
import { isBotHello } from '@/features/chats/util/bot-hello'
import { parseChatLink } from '@/features/chats/util/chat-links'
import { readName } from '@/features/chats/util/display-name'
import { isFoundHello, readHello } from '@/features/chats/util/invite'

// What a person sees in place of a message that carries a link: the chat draws a card, a payment
// request, a receipt or a wallet piece, and everywhere else the message is named the same way, never
// by its raw link with addresses inside. The message itself stays as it was: a report sends
// exactly what the person received.

type LabelCopy = Pick<
  ChatsCopy,
  'previewCard' | 'previewReceipt' | 'previewRequest' | 'previewWallet' | 'previewWalletAsk' | 'viaInvite'
>

/**
 * The human name of a message with a link, or null for plain text, which is shown as it is. A name
 * message and a search's hello have none: they say nothing to a person.
 */
export function messageLabel(text: string, copy: LabelCopy): string | null {
  if (readName(text) !== null || isFoundHello(text)) return ''
  if (readHello(text)) return copy.viaInvite
  if (isBotHello(text)) return '👋'
  const link = parseChatLink(text)
  if (!link) return null
  switch (link.kind) {
    case 'asset':
      return copy.previewCard
    case 'verified-request':
    case 'request':
      return copy.previewRequest
    case 'paid':
      return copy.previewReceipt
    case 'wallet-ask':
      return copy.previewWalletAsk
    case 'wallet':
      return copy.previewWallet
  }
}
