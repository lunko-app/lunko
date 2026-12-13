import * as SecureStore from 'expo-secure-store'

import { $contacts, loadContacts } from '@/features/chats/data-access/chat-directory'

// "Clear chat" hides the messages up to a time on this phone only; the time is kept per chat in the
// secure store. An index names every chat this phone cleared, so account deletion finds each mark even
// when the messaging session does not open and cannot list the chats.

/** Where this phone keeps the time up to which a chat was cleared on it. */
const clearedKey = (peerInboxId: string) => `chats.cleared.${peerInboxId}`
/** The chats this phone cleared. */
const CLEARED_INDEX_KEY = 'chats.cleared-index'

async function readClearedIndex(): Promise<string[]> {
  try {
    const saved = await SecureStore.getItemAsync(CLEARED_INDEX_KEY)
    const parsed: unknown = saved ? JSON.parse(saved) : []
    return Array.isArray(parsed) ? parsed.filter((peer): peer is string => typeof peer === 'string') : []
  } catch {
    return []
  }
}

/** Index writes run one after another, so two chats noted at once both stay in it. */
let noting: Promise<void> = Promise.resolve()

function noteClearedChat(peerInboxId: string): Promise<void> {
  noting = noting
    .then(async () => {
      const peers = await readClearedIndex()
      if (!peers.includes(peerInboxId)) {
        await SecureStore.setItemAsync(CLEARED_INDEX_KEY, JSON.stringify([...peers, peerInboxId]))
      }
    })
    .catch(() => undefined)
  return noting
}

/** The time up to which the chat with the peer is cleared on this phone; 0 when it never was. */
export async function readClearedUntil(peerInboxId: string): Promise<number> {
  const saved = await SecureStore.getItemAsync(clearedKey(peerInboxId))
  if (!saved) return 0
  // A mark made before the index existed joins it now.
  void noteClearedChat(peerInboxId)
  return Number(saved)
}

/** Hides the chat's messages up to `until` (a time in milliseconds) on this phone. */
export async function markChatCleared(peerInboxId: string, until: number): Promise<void> {
  await SecureStore.setItemAsync(clearedKey(peerInboxId), String(until))
  await noteClearedChat(peerInboxId)
}

/**
 * Account deletion: the marks of cleared chats leave the phone — for the peers the messaging session
 * named, every person this phone keeps a contact for and every chat in the index.
 */
export async function forgetClearedChats(peerInboxIds: readonly string[]): Promise<void> {
  await noting
  await loadContacts()
  const peers = new Set([...peerInboxIds, ...Object.keys($contacts.get()), ...(await readClearedIndex())])
  await Promise.all([...peers].map((peer) => SecureStore.deleteItemAsync(clearedKey(peer))))
  await SecureStore.deleteItemAsync(CLEARED_INDEX_KEY)
}
