import type { MessagingText } from '@/adapters/messaging/xmtp'
import { withText } from '@/features/chats/util/with-text'

// What each chat showed last in this run of the app, in memory only, never stored: a chat opened again
// shows it at once, and the phone's copy and the server follow.

const shown = new Map<string, MessagingText[]>()
/** Grows when the account goes, so a read that started before never brings its texts back. */
let generation = 0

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

/**
 * The texts each chat keeps on this phone, read into memory once the chat list is on screen, so a chat
 * opened for the first time in this run shows them at once instead of waiting for its own read. One chat
 * after another, in the order given; a chat that already shows something keeps it. Texts of mine the
 * server does not have yet show from the outbox, so they are left out, as the chat leaves them out.
 */
export async function prefetchShownTexts(
  peerInboxIds: readonly string[],
  read: (peerInboxId: string) => Promise<MessagingText[]>,
): Promise<void> {
  const at = generation
  for (const peerInboxId of peerInboxIds) {
    if (shown.has(peerInboxId)) continue
    let texts: MessagingText[] | null = null
    try {
      texts = await read(peerInboxId)
    } catch {
      // That chat reads its own copy when it opens.
    }
    if (generation !== at) return
    if (!texts || shown.has(peerInboxId)) continue
    shown.set(
      peerInboxId,
      texts.filter((text) => !(text.fromMe && text.delivery)).reduce<MessagingText[]>(withText, []),
    )
  }
}

/** Account deletion: nothing of the chats stays in memory. */
export function forgetShownTexts(): void {
  shown.clear()
  generation += 1
}
