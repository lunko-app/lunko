import { useEffect } from 'react'
import { AppState } from 'react-native'

import { checkStillOurs } from '@/features/account/data-access/revoked-here'
import { applyNewText, noteName, refreshChats } from '@/features/chats/data-access/chat-directory'
import { deliveredFromOutbox, onSentFromOutbox } from '@/features/chats/data-access/outbox'
import { forgetDraftOfDelivered, recoverUnsentTexts } from '@/features/chats/data-access/unsent-texts'
import { readName } from '@/features/chats/util/display-name'
import { setMessagingInFront, subscribeMessaging } from '@/features/messaging/data-access/shared-messaging'

/** After a burst of messages, one refresh of the list. */
const SETTLE_MS = 400
/** A broken stream closes the session; the list opens a new one after this pause. */
const REOPEN_MS = 5_000

/**
 * Keeps the messaging session open while the app runs and the chat list current: a new message updates the
 * row of its chat, a new chat or a request reads the chats again, and so does coming back to the app, when
 * texts that came while it was in the background are on the server only. In the background the live reader
 * stops. Texts of mine the phone kept but the server does not have go out again after a start, in every
 * chat, and a copy the server has takes mine out of the outbox also while its chat is closed. A phone
 * revoked with the recovery key hears it here and stops (revoked-here.ts). Draws nothing.
 */
export function ChatsListener() {
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null
    const later = (ms: number) => {
      if (timer) clearTimeout(timer)
      timer = setTimeout(() => void refreshChats(), ms)
    }
    const stillOurs = () => void checkStillOurs().catch(() => undefined)
    void refreshChats()
    stillOurs()
    void recoverUnsentTexts().catch((error: unknown) => console.warn('[chats] unsent texts not read:', String(error)))
    // A receipt's transfer draft stays until the server has the receipt.
    const stopDrafts = onSentFromOutbox(forgetDraftOfDelivered)
    const unsubscribe = subscribeMessaging(
      (text) => {
        if (text.fromMe && !text.delivery) {
          deliveredFromOutbox(text)
          forgetDraftOfDelivered(text)
        }
        // A friend's new name is kept as it comes, also while their chat is closed.
        const name = text.fromMe || !text.peerInboxId ? null : readName(text.text)
        if (name !== null && text.peerInboxId) void noteName(text.peerInboxId, name, text.sentAt.getTime())
        if (!applyNewText(text)) later(SETTLE_MS)
      },
      () => later(REOPEN_MS),
    )
    // In the background nothing is fetched: the live reader stops and starts again on return,
    // and the chats are read again then.
    const appState = AppState.addEventListener('change', (state) => {
      if (state === 'background') setMessagingInFront(false)
      if (state === 'active') {
        setMessagingInFront(true)
        later(0)
        stillOurs()
      }
    })
    return () => {
      if (timer) clearTimeout(timer)
      stopDrafts()
      unsubscribe()
      appState.remove()
    }
  }, [])
  return null
}
