import { useCallback, useEffect, useRef, useState } from 'react'
import { AppState } from 'react-native'

import type { MessagingSession, MessagingText } from '@/adapters/messaging/xmtp'
import { noteName } from '@/features/chats/data-access/chat-directory'
import { clearedUntilKnown, markChatCleared, readClearedUntil } from '@/features/chats/data-access/cleared-chats'
import { keepShownTexts, shownTexts } from '@/features/chats/data-access/shown-chats'
import { afterQueue, withoutEcho } from '@/features/chats/util/outgoing'
import { readName, visibleTexts } from '@/features/chats/util/display-name'
import { forgetTranslations } from '@/features/chats/util/translation-cache'
import { openSharedMessaging, subscribeMessaging } from '@/features/messaging/data-access/shared-messaging'
import { formatError } from '@/features/wallet/util/format-error'

export type ConversationState =
  { status: 'connecting' } | { status: 'ready'; inboxId: string } | { status: 'failed'; error: string }

const MAX_SHOWN = 100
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

/** Texts on their way out get ids of their own until the server gives theirs. */
let outgoingCount = 0

/**
 * One direct conversation, end-to-end encrypted on the phone: shows the history, then new texts
 * as they arrive. The app's single messaging session stays open when the screen closes. A chat
 * opened again in the same run of the app shows at once what it showed last (memory only).
 */
export function useConversation(peerInboxId: string) {
  const session = useRef<MessagingSession | null>(null)
  const [state, setState] = useState<ConversationState>({ status: 'connecting' })
  const [texts, setTexts] = useState<MessagingText[]>(() => shownTexts(peerInboxId))
  // A text the person sent shows at once; it leaves this list when the server has it.
  const [outgoing, setOutgoing] = useState<MessagingText[]>([])
  const sendQueue = useRef<Promise<unknown>>(Promise.resolve())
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
      // A name message is kept as the person's name and never shown.
      const name = text.fromMe ? null : readName(text.text)
      if (name !== null) void noteName(peerInboxId, name, text.sentAt.getTime())
      setTexts((current) =>
        current.some((shown) => shown.id === text.id)
          ? current
          : [...current, text].sort((a, b) => a.sentAt.getTime() - b.sentAt.getTime()).slice(-MAX_SHOWN),
      )
    },
    [peerInboxId],
  )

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
        // The server's copy of a text sent from here takes the place of the one shown while it went out.
        if (text.peerInboxId === peerInboxId && text.fromMe) {
          setOutgoing((current) => withoutEcho(current, text))
        }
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
   * Shows the text at once and sends it in the background, one text after another so they arrive in
   * order. Resolves when the server has it; a failure takes the text back off the screen.
   */
  const send = useCallback(
    async (text: string) => {
      const open = session.current
      if (!open) throw new Error('The chat is not connected yet.')
      outgoingCount += 1
      const shown: MessagingText = {
        conversationId: '',
        fromMe: true,
        id: `outgoing:${outgoingCount}`,
        peerInboxId,
        senderInboxId: open.inboxId,
        sentAt: new Date(),
        text,
      }
      setOutgoing((current) => [...current, shown])
      const takeBack = () => setOutgoing((current) => current.filter((item) => item.id !== shown.id))
      const { done, queue } = afterQueue(sendQueue.current, async () => {
        const startedAt = Date.now()
        let id: string
        try {
          id = await open.sendText(peerInboxId, text)
        } catch (error) {
          takeBack()
          throw error
        }
        const at = Date.now()
        if (__DEV__) console.log(`[delivery] sent ${id.slice(0, 12)} at ${at}; published in ${at - startedAt} ms`)
        // In one go, so the text never shows twice for a frame.
        takeBack()
        add({ ...shown, id })
      })
      sendQueue.current = queue
      await done
    },
    [add, peerInboxId],
  )

  /** Hides every message shown now, on this phone only; the next messages appear as usual. */
  const clear = useCallback(async () => {
    const until = texts.reduce((latest, text) => Math.max(latest, text.sentAt.getTime()), 0)
    await markChatCleared(peerInboxId, until)
    setClearedUntil(until)
    forgetTranslations()
  }, [peerInboxId, texts])

  const shown =
    clearedUntil === null
      ? []
      : [...visibleTexts(texts), ...outgoing].filter((text) => text.sentAt.getTime() > clearedUntil)

  return { clear, retry, send, state, texts: shown }
}
