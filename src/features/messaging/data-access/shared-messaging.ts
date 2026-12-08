import { connectMessaging, type MessagingSession, type MessagingText } from '@/adapters/messaging/xmtp'
import { XMTP_URL } from '@/core/config'
import { linkInboxToName } from '@/features/messaging/data-access/inbox-binding'
import { fetchMessagingToken } from '@/features/messaging/data-access/messaging-token'

// One messaging session for the whole app. The SDK allows one message reader per database, so
// every screen shares this session instead of opening its own; it stays open while the app runs.

type TextListener = (text: MessagingText) => void
type ErrorListener = (error: unknown) => void

const textListeners = new Set<TextListener>()
const errorListeners = new Set<ErrorListener>()
let opening: Promise<MessagingSession> | null = null

export function openSharedMessaging(): Promise<MessagingSession> {
  if (opening) return opening
  const next: Promise<MessagingSession> = connectMessaging({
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
  })
  next.then(
    (session) => void linkInboxToName(session),
    () => {
      if (opening === next) opening = null
    },
  )
  opening = next
  return next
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
