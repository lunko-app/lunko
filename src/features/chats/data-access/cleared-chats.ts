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

/** The marks read in this run of the app, so a chat opened again needs no read of the secure store. */
const knownMarks = new Map<string, number>()

/** The time up to which the chat with the peer is cleared on this phone; 0 when it never was. */
export async function readClearedUntil(peerInboxId: string): Promise<number> {
  const known = knownMarks.get(peerInboxId)
  if (known !== undefined) return known
  const saved = await SecureStore.getItemAsync(clearedKey(peerInboxId))
  const until = saved ? Number(saved) : 0
  knownMarks.set(peerInboxId, until)
  // A mark made before the index existed joins it now.
  if (saved) void noteClearedChat(peerInboxId)
  return until
}

/** The mark when it was read in this run of the app already; null when it was not. */
export function clearedUntilKnown(peerInboxId: string): number | null {
  return knownMarks.get(peerInboxId) ?? null
}

/** Hides the chat's messages up to `until` (a time in milliseconds) on this phone. */
export async function markChatCleared(peerInboxId: string, until: number): Promise<void> {
  await SecureStore.setItemAsync(clearedKey(peerInboxId), String(until))
  knownMarks.set(peerInboxId, until)
  await noteClearedChat(peerInboxId)
}

/**
 * Account deletion: the marks of cleared chats leave the phone — for the peers the messaging session
 * named, every person this phone keeps a contact for and every chat in the index.
 */
export async function forgetClearedChats(peerInboxIds: readonly string[]): Promise<void> {
  // Memory first: a step below that fails leaves nothing of this account for the next one.
  knownMarks.clear()
  await noting
  await loadContacts()
  const peers = new Set([...peerInboxIds, ...Object.keys($contacts.get()), ...(await readClearedIndex())])
  await Promise.all([...peers].map((peer) => SecureStore.deleteItemAsync(clearedKey(peer))))
  await SecureStore.deleteItemAsync(CLEARED_INDEX_KEY)
}
