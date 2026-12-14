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

/** Account deletion: nothing of the chats stays in memory. */
export function forgetShownTexts(): void {
  shown.clear()
}
