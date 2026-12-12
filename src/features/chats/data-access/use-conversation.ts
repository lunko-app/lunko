import * as SecureStore from 'expo-secure-store'
import { useCallback, useEffect, useRef, useState } from 'react'
import { AppState } from 'react-native'

import type { MessagingSession, MessagingText } from '@/adapters/messaging/xmtp'
import { noteName } from '@/features/chats/data-access/chat-directory'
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

/** Where this phone keeps the time up to which a chat was cleared on it. */
const clearedKey = (peerInboxId: string) => `chats.cleared.${peerInboxId}`

/** Account deletion: the marks of cleared chats leave the phone. */
export async function forgetClearedChats(peerInboxIds: string[]): Promise<void> {
  await Promise.all(peerInboxIds.map((peer) => SecureStore.deleteItemAsync(clearedKey(peer))))
}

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
 * as they arrive. The app's single messaging session stays open when the screen closes.
 */
export function useConversation(peerInboxId: string) {
  const session = useRef<MessagingSession | null>(null)
  const [state, setState] = useState<ConversationState>({ status: 'connecting' })
  const [texts, setTexts] = useState<MessagingText[]>([])
  const [attempt, setAttempt] = useState(0)
  // Messages up to this time are cleared on this phone only; null while it is being read.
  const [clearedUntil, setClearedUntil] = useState<number | null>(null)

  useEffect(() => {
    let cancelled = false
    void SecureStore.getItemAsync(clearedKey(peerInboxId)).then((saved) => {
      if (!cancelled) setClearedUntil(saved ? Number(saved) : 0)
    })
    return () => {
      cancelled = true
    }
  }, [peerInboxId])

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

  const send = useCallback(
    async (text: string) => {
      if (!session.current) throw new Error('The chat is not connected yet.')
      const startedAt = Date.now()
      const id = await session.current.sendText(peerInboxId, text)
      const at = Date.now()
      if (__DEV__) console.log(`[delivery] sent ${id.slice(0, 12)} at ${at}; published in ${at - startedAt} ms`)
    },
    [peerInboxId],
  )

  /** Hides every message shown now, on this phone only; the next messages appear as usual. */
  const clear = useCallback(async () => {
    const until = texts.reduce((latest, text) => Math.max(latest, text.sentAt.getTime()), 0)
    await SecureStore.setItemAsync(clearedKey(peerInboxId), String(until))
    setClearedUntil(until)
    forgetTranslations()
  }, [peerInboxId, texts])

  const shown = clearedUntil === null ? [] : visibleTexts(texts).filter((text) => text.sentAt.getTime() > clearedUntil)

  return { clear, retry, send, state, texts: shown }
}
