import { useCallback, useEffect, useRef, useState } from 'react'

import type { MessagingSession, MessagingText } from '@/adapters/messaging/xmtp'
import { openSharedMessaging, subscribeMessaging } from '@/features/messaging/data-access/shared-messaging'
import { formatError } from '@/features/wallet/util/format-error'

export type MessagingState =
  | { status: 'idle' }
  | { status: 'connecting' }
  | { status: 'connected'; inboxId: string; connectedInMs: number }
  | { status: 'failed'; error: string }

export interface ShownText extends MessagingText {
  /** For a test bot echo: time from our send to the echo arriving on the stream. */
  roundTripMs?: number
  /** For a live text from another phone: arrival time minus the sender's clock at sending. */
  deliveredInMs?: number
}

/** The development test bot answers every text with this prefix and the original text. */
const ECHO_PREFIX = 'echo: '
const MAX_SHOWN = 50

export function useMessagingSession() {
  const session = useRef<MessagingSession | null>(null)
  const unsubscribe = useRef<(() => void) | null>(null)
  const sentAt = useRef(new Map<string, number>())
  const [state, setState] = useState<MessagingState>({ status: 'idle' })
  const [texts, setTexts] = useState<ShownText[]>([])

  const addText = useCallback((text: MessagingText, live: boolean) => {
    let roundTripMs: number | undefined
    let deliveredInMs: number | undefined
    if (!text.fromMe && text.text.startsWith(ECHO_PREFIX)) {
      const original = text.text.slice(ECHO_PREFIX.length)
      const startedAt = sentAt.current.get(original)
      if (startedAt !== undefined) {
        roundTripMs = Date.now() - startedAt
        sentAt.current.delete(original)
      }
    } else if (!text.fromMe && live) {
      deliveredInMs = Math.max(0, Date.now() - text.sentAt.getTime())
    }
    setTexts((current) =>
      current.some((shown) => shown.id === text.id)
        ? current
        : [...current, { ...text, deliveredInMs, roundTripMs }].slice(-MAX_SHOWN),
    )
  }, [])

  const connect = useCallback(
    async (peerInboxId?: string) => {
      setState({ status: 'connecting' })
      const startedAt = Date.now()
      try {
        unsubscribe.current?.()
        unsubscribe.current = subscribeMessaging(
          (text) => addText(text, true),
          (error) => setState({ error: formatError(error), status: 'failed' }),
        )
        const next = await openSharedMessaging()
        session.current = next
        if (peerInboxId) {
          for (const text of await next.history(peerInboxId)) addText(text, false)
        }
        setState({ connectedInMs: Date.now() - startedAt, inboxId: next.inboxId, status: 'connected' })
      } catch (error) {
        setState({ error: formatError(error), status: 'failed' })
      }
    },
    [addText],
  )

  const send = useCallback(async (peerInboxId: string, text: string) => {
    if (!session.current) throw new Error('Connect to the messaging server first.')
    sentAt.current.set(text, Date.now())
    await session.current.sendText(peerInboxId, text)
  }, [])

  // The app's messaging session is shared and stays open; leaving the screen only stops listening.
  useEffect(
    () => () => {
      unsubscribe.current?.()
      unsubscribe.current = null
      session.current = null
    },
    [],
  )

  return { connect, send, state, texts }
}
