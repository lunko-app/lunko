import * as SecureStore from 'expo-secure-store'
import { useCallback, useEffect, useRef, useState } from 'react'

import type { MessagingSession, MessagingText } from '@/adapters/messaging/xmtp'
import { openSharedMessaging, subscribeMessaging } from '@/features/messaging/data-access/shared-messaging'
import { formatError } from '@/features/wallet/util/format-error'

export type ConversationState =
  { status: 'connecting' } | { status: 'ready'; inboxId: string } | { status: 'failed'; error: string }

const MAX_SHOWN = 100

/** Where this phone keeps the time up to which a chat was cleared on it. */
const clearedKey = (peerInboxId: string) => `chats.cleared.${peerInboxId}`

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
      if (!text.fromMe && text.senderInboxId !== peerInboxId) return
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
    const unsubscribe = subscribeMessaging(
      (text) => {
        if (!cancelled) add(text)
      },
      (error) => {
        if (cancelled) return
        session.current = null
        setState({ error: formatError(error), status: 'failed' })
      },
    )
    void (async () => {
      try {
        const opened = await openSharedMessaging()
        if (cancelled) return
        session.current = opened
        for (const text of await opened.history(peerInboxId, 50)) add(text)
        if (!cancelled) setState({ inboxId: opened.inboxId, status: 'ready' })
      } catch (error) {
        if (!cancelled) setState({ error: formatError(error), status: 'failed' })
      }
    })()
    return () => {
      cancelled = true
      unsubscribe()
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
      await session.current.sendText(peerInboxId, text)
    },
    [peerInboxId],
  )

  /** Hides every message shown now, on this phone only; the next messages appear as usual. */
  const clear = useCallback(async () => {
    const until = texts.reduce((latest, text) => Math.max(latest, text.sentAt.getTime()), 0)
    await SecureStore.setItemAsync(clearedKey(peerInboxId), String(until))
    setClearedUntil(until)
  }, [peerInboxId, texts])

  const shown = clearedUntil === null ? [] : texts.filter((text) => text.sentAt.getTime() > clearedUntil)

  return { clear, retry, send, state, texts: shown }
}
