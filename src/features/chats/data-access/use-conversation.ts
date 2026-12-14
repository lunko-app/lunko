import { useStore } from '@nanostores/react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { AppState } from 'react-native'

import type { MessagingSession, MessagingText } from '@/adapters/messaging/xmtp'
import { noteName } from '@/features/chats/data-access/chat-directory'
import { clearedUntilKnown, markChatCleared, readClearedUntil } from '@/features/chats/data-access/cleared-chats'
import {
  $outbox,
  adoptIntoOutbox,
  deleteFromOutbox,
  deliveredFromOutbox,
  onSentFromOutbox,
  outboxOf,
  retryFromOutbox,
  sendFromOutbox,
  sendOnceFromOutbox,
} from '@/features/chats/data-access/outbox'
import { keepShownTexts, shownTexts } from '@/features/chats/data-access/shown-chats'
import { readName, visibleTexts } from '@/features/chats/util/display-name'
import { withText } from '@/features/chats/util/with-text'
import { forgetTranslations } from '@/features/chats/util/translation-cache'
import { openSharedMessaging, subscribeMessaging } from '@/features/messaging/data-access/shared-messaging'
import { formatError } from '@/features/wallet/util/format-error'

export type ConversationState =
  { status: 'connecting' } | { status: 'ready'; inboxId: string } | { status: 'failed'; error: string }

/** After the message reader stops, the chat reads the phone's copy and the server again this often… */
const CATCH_UP_EVERY_MS = 15_000
/** …for this long after the last stop, so texts sent meanwhile appear once the network is back. */
const CATCH_UP_FOR_MS = 120_000

/**
 * Delivery timings for the device log of a development build: a message's short id and clock times,
 * never its text. Message ids are the same on both phones, so the sender's and the reader's lines pair
 * up. A release build logs nothing about messages.
 */
function logReceived(text: MessagingText, at: number) {
  if (!__DEV__) return
  const sentAt = text.sentAt.getTime()
  console.log(`[delivery] received ${text.id.slice(0, 12)} at ${at}; sent at ${sentAt}; ${at - sentAt} ms`)
}

/**
 * One direct conversation, end-to-end encrypted on the phone: shows the history, then new texts
 * as they arrive. The app's single messaging session stays open when the screen closes. A chat
 * opened again in the same run of the app shows at once what it showed last (memory only).
 * Texts on their way out come from the outbox, which outlives the screen.
 */
export function useConversation(peerInboxId: string) {
  const session = useRef<MessagingSession | null>(null)
  const [state, setState] = useState<ConversationState>({ status: 'connecting' })
  const [texts, setTexts] = useState<MessagingText[]>(() => shownTexts(peerInboxId))
  const outgoing = outboxOf(useStore($outbox), peerInboxId)
  const [attempt, setAttempt] = useState(0)
  // Messages up to this time are cleared on this phone only; null while it is being read.
  const [clearedUntil, setClearedUntil] = useState<number | null>(() => clearedUntilKnown(peerInboxId))

  useEffect(() => {
    let cancelled = false
    void readClearedUntil(peerInboxId).then((until) => {
      if (!cancelled) setClearedUntil(until)
    })
    return () => {
      cancelled = true
    }
  }, [peerInboxId])

  useEffect(() => {
    keepShownTexts(
      peerInboxId,
      texts.filter((text) => text.peerInboxId === peerInboxId),
    )
  }, [peerInboxId, texts])

  const add = useCallback(
    (text: MessagingText) => {
      // The stream carries every conversation; this screen shows the one with the peer.
      if (text.peerInboxId !== peerInboxId) return
      // A text of mine the server does not have yet waits in the outbox, and shows from there.
      if (text.fromMe && text.delivery) {
        adoptIntoOutbox(text, openSharedMessaging)
        return
      }
      if (text.fromMe) deliveredFromOutbox(text)
      // A name message is kept as the person's name and never shown.
      const name = text.fromMe ? null : readName(text.text)
      if (name !== null) void noteName(peerInboxId, name, text.sentAt.getTime())
      setTexts((current) => withText(current, text))
    },
    [peerInboxId],
  )

  // A text that went out while the chat was open joins it at once, before the server's copy comes back.
  useEffect(() => onSentFromOutbox(add), [add])

  useEffect(() => {
    let cancelled = false
    let catchUp: ReturnType<typeof setInterval> | null = null
    let catchUpUntil = 0
    const readAgain = () => {
      if (!session.current) return
      void session.current
        .history(peerInboxId, 50)
        .then((texts) => {
          if (!cancelled) for (const text of texts) add(text)
        })
        .catch(() => undefined)
    }
    const unsubscribe = subscribeMessaging(
      (text) => {
        if (cancelled) return
        if (text.peerInboxId === peerInboxId && !text.fromMe) logReceived(text, Date.now())
        add(text)
      },
      () => {
        // The reader stopped (no network, for example) and starts again by itself. The chat stays
        // on screen from the phone's own copy and keeps looking for texts that came meanwhile.
        if (cancelled) return
        catchUpUntil = Date.now() + CATCH_UP_FOR_MS
        catchUp ??= setInterval(() => {
          if (Date.now() < catchUpUntil) return readAgain()
          if (catchUp) clearInterval(catchUp)
          catchUp = null
        }, CATCH_UP_EVERY_MS)
      },
    )
    void (async () => {
      try {
        const opened = await openSharedMessaging()
        if (cancelled) return
        session.current = opened
        // The phone's copy first, at once; then what the server has (without a network that waits).
        for (const text of await opened.history(peerInboxId, 50, true)) add(text)
        if (!cancelled) setState({ inboxId: opened.inboxId, status: 'ready' })
        readAgain()
      } catch (error) {
        if (!cancelled) setState({ error: formatError(error), status: 'failed' })
      }
    })()
    // Texts that came while the app was in the background are on the server until a sync.
    const appState = AppState.addEventListener('change', (next) => {
      if (next === 'active') readAgain()
    })
    return () => {
      cancelled = true
      if (catchUp) clearInterval(catchUp)
      unsubscribe()
      appState.remove()
      session.current = null
    }
  }, [add, attempt, peerInboxId])

  const retry = useCallback(() => {
    setState({ status: 'connecting' })
    setAttempt((value) => value + 1)
  }, [])

  /**
   * Shows the text at once and sends it in the background, after the texts sent before it, through the
   * outbox: the text is kept on the phone and survives the chat and the app being closed. Resolves once
   * it is kept; a text that does not go out shows as not sent, with "Try again", and never comes back
   * into the field.
   */
  const send = useCallback(
    (text: string) => sendFromOutbox(peerInboxId, text, openSharedMessaging, session.current?.inboxId),
    [peerInboxId],
  )

  /** A card a sheet may send again (a wallet ask): never a second copy while one is in the outbox. */
  const sendOnce = useCallback(
    (text: string) => sendOnceFromOutbox(peerInboxId, text, openSharedMessaging, session.current?.inboxId),
    [peerInboxId],
  )

  /** "Try again" on a text that did not go out: every text of the chat that did not go out goes again. */
  const retrySend = useCallback((id: string) => retryFromOutbox(peerInboxId, id), [peerInboxId])

  /** "Delete" on a text that did not go out: it leaves the chat and the phone; the texts after it go on. */
  const deleteSend = useCallback((id: string) => deleteFromOutbox(peerInboxId, id), [peerInboxId])

  /** The texts on their way that "Delete" can still cancel: not one the library is handing to the server. */
  const deletable: ReadonlySet<string> = new Set(outgoing.filter((text) => text.cancellable).map((text) => text.id))

  /** Hides every message shown now, on this phone only; the next messages appear as usual. */
  const clear = useCallback(async () => {
    const until = texts.reduce((latest, text) => Math.max(latest, text.sentAt.getTime()), 0)
    await markChatCleared(peerInboxId, until)
    setClearedUntil(until)
    forgetTranslations()
  }, [peerInboxId, texts])

  // Texts on their way out stay last, in the order they were sent, and are never cleared away.
  const shown =
    clearedUntil === null
      ? []
      : [...visibleTexts(texts).filter((text) => text.sentAt.getTime() > clearedUntil), ...outgoing]

  return { clear, deletable, deleteSend, retry, retrySend, send, sendOnce, state, texts: shown }
}
