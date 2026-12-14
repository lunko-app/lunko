import type { MessagingSession, MessagingText } from '@/adapters/messaging/xmtp'
import { XMTP_URL } from '@/core/config'
import { linkInboxToName } from '@/features/messaging/data-access/inbox-binding'
import { fetchMessagingToken } from '@/features/messaging/data-access/messaging-token'

// One messaging session for the whole app. The SDK allows one message reader per database, so
// every screen shares this session instead of opening its own; it stays open while the app runs.
//
// The messaging library is read only when a session is first needed, never at start: importing it
// starts its native runtime and runs a large script, and the first screen does not wait for that.

type MessagingAdapter = typeof import('@/adapters/messaging/xmtp')

function messagingAdapter(): MessagingAdapter {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  return require('@/adapters/messaging/xmtp') as MessagingAdapter
}

type TextListener = (text: MessagingText) => void
type ErrorListener = (error: unknown) => void

const textListeners = new Set<TextListener>()
const errorListeners = new Set<ErrorListener>()
let opening: Promise<MessagingSession> | null = null
/** Set while an account deletion wipes the phone: no screen may open a session (and make new keys) then. */
let erasing = false

export function openSharedMessaging(): Promise<MessagingSession> {
  if (erasing) return Promise.reject(new Error('the account is being deleted'))
  if (opening) return opening
  // Inside the promise, so a library that fails to load is a session that did not open, as before.
  const next: Promise<MessagingSession> = (async () =>
    messagingAdapter().connectMessaging({
      getToken: fetchMessagingToken,
      onError: (error) => {
        // The message reader stopped (no network, for example) and starts again on its own; the
        // session stays open, so screens keep showing the chats kept on the phone.
        for (const listener of errorListeners) listener(error)
      },
      onText: (text) => {
        for (const listener of textListeners) listener(text)
      },
      serverUrl: XMTP_URL,
    }))()
  next.then(
    (session) => void linkInboxToName(session),
    () => {
      if (opening === next) opening = null
    },
  )
  opening = next
  return next
}

/**
 * Account deletion: erases the messaging data this phone keeps (`MessagingSession.erase`) and
 * forgets the session, so a new account opens a new one. The people of its chats go into `peers`
 * before the erase, for the marks this phone kept about them, so they are there even when the erase
 * fails. A phone whose session does not open loses the keys and the folder of the messaging database
 * all the same; the marks of its chats are found another way (`forgetClearedChats`).
 */
export async function eraseSharedMessaging(peers: string[] = []): Promise<string[]> {
  const session = await (opening ?? openSharedMessaging()).catch(() => null)
  erasing = true
  opening = null
  if (!session) {
    await messagingAdapter().forgetMessagingOnDevice()
    return peers
  }
  peers.push(...(await session.allPeers().catch(() => [])))
  await session.erase()
  return peers
}

/**
 * The app went to the background (`false`) or came back (`true`): the open session's live reader stops
 * and starts again. A session that is not open yet is left alone; it opens with its reader running.
 */
export function setMessagingInFront(inFront: boolean): void {
  void opening?.then((session) => (inFront ? session.resume?.() : session.pause?.())).catch(() => undefined)
}

/**
 * A wipe of this phone without the network: no screen may open a session from now on, and the open one stops
 * reading. Its keys and database folder go in the next steps of the wipe.
 */
export function dropSharedMessaging(): void {
  erasing = true
  const open = opening
  opening = null
  void open?.then((session) => session.pause?.()).catch(() => undefined)
}

/** After the deletion: the next account opens its own session. */
export function endMessagingErase(): void {
  erasing = false
}

/** Live texts and the reader's stops of the shared session, until the returned function is called. */
export function subscribeMessaging(onText: TextListener, onError: ErrorListener): () => void {
  textListeners.add(onText)
  errorListeners.add(onError)
  return () => {
    textListeners.delete(onText)
    errorListeners.delete(onError)
  }
}
