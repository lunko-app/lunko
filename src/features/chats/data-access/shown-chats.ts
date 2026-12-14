import type { MessagingText } from '@/adapters/messaging/xmtp'

// What each chat showed last in this run of the app, in memory only, never stored: a chat opened again
// shows it at once, and the phone's copy and the server follow.

const shown = new Map<string, MessagingText[]>()

export function shownTexts(peerInboxId: string): MessagingText[] {
  return shown.get(peerInboxId) ?? []
}

export function keepShownTexts(peerInboxId: string, texts: MessagingText[]): void {
  shown.set(peerInboxId, texts)
}

/** How many texts of a chat memory keeps, as the chat shows at most. */
const MAX_KEPT = 100

/** A text of mine the server just took, kept even while its chat is closed; it takes the place of an older copy. */
export function keepSentText(peerInboxId: string, text: MessagingText): void {
  const current = shown.get(peerInboxId) ?? []
  const others = current.filter((item) => item.id !== text.id)
  shown.set(peerInboxId, [...others, text].sort((a, b) => a.sentAt.getTime() - b.sentAt.getTime()).slice(-MAX_KEPT))
}

/** Account deletion: nothing of the chats stays in memory. */
export function forgetShownTexts(): void {
  shown.clear()
}
