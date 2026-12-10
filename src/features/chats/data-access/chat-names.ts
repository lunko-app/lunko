import * as SecureStore from 'expo-secure-store'

import type { ChatSummary, MessagingSession, MessagingText } from '@/adapters/messaging/xmtp'
import { nameLink, readName } from '@/features/chats/util/display-name'
import { formatError } from '@/features/wallet/util/format-error'

// Names between friends (C-135, T-216). My phone tells every chat I accepted the name I chose, as a
// hidden message inside the chat itself: end-to-end encrypted, so no server learns or keeps it. It
// goes once, and again only when the name changes. Requests from strangers and bots never get it.
// The other side reads the newest such message from the person, never one of its own.

const NAMES_SENT_KEY = 'chats.names-sent'

type IsBot = (inboxId: string) => boolean

/** The chats a name goes to and comes from: accepted ones with people. */
function shares(chat: ChatSummary, isBot: IsBot): boolean {
  return chat.consent === 'allowed' && !isBot(chat.peerInboxId)
}

async function sentNames(): Promise<Record<string, string>> {
  try {
    const saved = await SecureStore.getItemAsync(NAMES_SENT_KEY)
    return saved ? (JSON.parse(saved) as Record<string, string>) : {}
  } catch {
    return {}
  }
}

/** One round at a time: two refreshes close together never send the same name twice. */
let sharing: Promise<void> = Promise.resolve()

/**
 * Sends my name to each accepted people chat whose last name from me differs; an empty name takes
 * back one sent before. A send that fails stops the round: the next refresh tries again.
 */
export function shareMyName(
  session: Pick<MessagingSession, 'sendText'>,
  chats: ChatSummary[],
  name: string | undefined,
  isBot: IsBot,
): Promise<void> {
  const round = sharing.then(() => shareRound(session, chats, name ?? '', isBot))
  sharing = round.catch(() => undefined)
  return round
}

async function shareRound(
  session: Pick<MessagingSession, 'sendText'>,
  chats: ChatSummary[],
  want: string,
  isBot: IsBot,
): Promise<void> {
  const sent = await sentNames()
  for (const chat of chats) {
    if (!shares(chat, isBot) || (sent[chat.peerInboxId] ?? '') === want) continue
    try {
      await session.sendText(chat.peerInboxId, nameLink(want))
    } catch (error) {
      console.warn('[chats] name not sent:', formatError(error))
      return
    }
    sent[chat.peerInboxId] = want
    await SecureStore.setItemAsync(NAMES_SENT_KEY, JSON.stringify(sent))
  }
}

/** The newest name the other person sent in these texts, with when they sent it. */
export function newestName(texts: MessagingText[]): { at: number; name: string } | null {
  let newest: { at: number; name: string } | null = null
  for (const text of texts) {
    const name = text.fromMe ? null : readName(text.text)
    if (name === null) continue
    const at = text.sentAt.getTime()
    if (!newest || at > newest.at) newest = { at, name }
  }
  return newest
}

/**
 * Reads the newest name in each accepted people chat from the phone's own copy, once per chat in a
 * run (`read` remembers which); a chat that is open catches later ones as they arrive.
 */
export async function learnNames(
  session: Pick<MessagingSession, 'history'>,
  chats: ChatSummary[],
  isBot: IsBot,
  read: Set<string>,
  note: (inboxId: string, name: string, at: number) => Promise<void>,
): Promise<void> {
  for (const chat of chats) {
    if (!shares(chat, isBot) || read.has(chat.peerInboxId)) continue
    read.add(chat.peerInboxId)
    try {
      const newest = newestName(await session.history(chat.peerInboxId, 50, true))
      if (newest) await note(chat.peerInboxId, newest.name, newest.at)
    } catch (error) {
      console.warn('[chats] names not read:', formatError(error))
    }
  }
}

/** Sign-out: which chats had my name is forgotten with the chats. */
export async function forgetSentNames(): Promise<void> {
  await SecureStore.deleteItemAsync(NAMES_SENT_KEY)
}
