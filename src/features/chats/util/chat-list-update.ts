import type { ChatSummary, MessagingText } from '@/adapters/messaging/port'
import { readName } from '@/features/chats/util/display-name'

/** The chats and requests the list shows, newest first. */
export interface ChatLists {
  chats: ChatSummary[]
  requests: ChatSummary[]
}

/** What the list sorts by: the newest text it shows, or when the chat started. */
export function newestFirstKey(chat: ChatSummary): number {
  return (chat.last?.sentAt ?? chat.createdAt).getTime()
}

/**
 * A new text from the live stream, applied to the one chat it belongs to: that row shows it and moves up,
 * every other row stays the same object. Returns null when only a full read of the chats can place it: a
 * chat the list does not have yet, a request (its hello may accept it), or a text of no one-to-one chat. A
 * name message changes no row, the same as in a full read.
 */
export function withNewText(lists: ChatLists, text: MessagingText): ChatLists | null {
  if (!text.peerInboxId) return null
  const index = lists.chats.findIndex((chat) => chat.peerInboxId === text.peerInboxId)
  if (index < 0) return null
  if (readName(text.text) !== null) return lists
  const chat = lists.chats[index]
  if (chat.last && (chat.last.id === text.id || chat.last.sentAt.getTime() > text.sentAt.getTime())) return lists
  const updated: ChatSummary = { ...chat, last: text }
  const chats = lists.chats.filter((_, at) => at !== index)
  const place = chats.findIndex((other) => newestFirstKey(other) < newestFirstKey(updated))
  chats.splice(place < 0 ? chats.length : place, 0, updated)
  return { chats, requests: lists.requests }
}
