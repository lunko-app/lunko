import type { MessagingText } from '@/adapters/messaging/port'

/** How many texts a chat shows. */
export const MAX_SHOWN = 100

/**
 * Adds `text` to the chat's texts, or puts it in the place of the copy with the same id: the server's
 * copy of a text of mine replaces the phone's (its time is the server's). A copy that says the server
 * does not have the text yet never replaces one that says it does.
 */
export function withText(current: MessagingText[], text: MessagingText): MessagingText[] {
  const at = current.findIndex((shown) => shown.id === text.id)
  if (at !== -1) {
    const shown = current[at]
    if (!shown.delivery && text.delivery) return current
    if (
      shown.delivery === text.delivery &&
      shown.sentAt.getTime() === text.sentAt.getTime() &&
      shown.text === text.text
    ) {
      return current
    }
  }
  const others = at === -1 ? current : current.filter((_, index) => index !== at)
  return [...others, text].sort((a, b) => a.sentAt.getTime() - b.sentAt.getTime()).slice(-MAX_SHOWN)
}
