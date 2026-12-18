import type { MessagingSession, MessagingText, RecoveryIdentity } from '@/adapters/messaging/xmtp'
import { XMTP_URL } from '@/core/config'
import { announceThisDevice } from '@/features/account/data-access/device-note'
import { $revokedHere, isRevokedHere, onRevokedHere } from '@/features/account/data-access/revoked-here'
import { chatMemoryOf } from '@/features/messaging/data-access/chat-memory'
import { linkInboxToName } from '@/features/messaging/data-access/inbox-binding'
import { fetchMessagingToken } from '@/features/messaging/data-access/messaging-token'
import { newDeviceHello } from '@/features/messaging/data-access/new-device-hello'
import { formatError } from '@/features/wallet/util/format-error'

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
/** Another device's note came in: this phone answers once the burst is over (device-note.ts). */
let answering: ReturnType<typeof setTimeout> | null = null
const ANSWER_AFTER_MS = 2_000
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
      onDeviceNote: () => {
        if (answering) clearTimeout(answering)
        answering = setTimeout(() => {
          answering = null
          opening?.then((session) => announceThisDevice(session)).catch(() => undefined)
        }, ANSWER_AFTER_MS)
      },
      // A person's new device gets the hello with this account's @name before a kept text (new-device-hello.ts).
      newDeviceHello,
      // What that check keeps on the phone: each chat's devices, and a text taken off the library for a moment.
      memoryOf: chatMemoryOf,
      onText: (text) => {
        for (const listener of textListeners) listener(text)
      },
      serverUrl: XMTP_URL,
    }))()
  next.then(
    (session) => {
      void isRevokedHere()
        .then((revoked) => (revoked ? stopRevoked(session) : undefined))
        .catch(() => undefined)
      void linkInboxToName(session)
      // An account with a recovery key: this phone tells its other devices who it is (device-note.ts).
      void announceThisDevice(session)
      // A replace of the recovery key a break stopped between its two steps goes on (account-recovery.ts).
      // Loaded lazily: that module opens this session itself.
      void import('@/features/account/data-access/account-recovery')
        .then((recovery) => recovery.resumeUnfinishedReplace())
        .catch((error: unknown) => console.warn('[recovery] replace not resumed:', formatError(error)))
    },
    () => {
      if (opening === next) opening = null
    },
  )
  opening = next
  return next
}

/**
 * This phone was revoked: its alert registration leaves the messaging server while the last token still lives (later
 * the first signal Edge refuses removes it), and the reader stops for good. The chats kept on the phone stay readable.
 */
async function stopRevoked(session: MessagingSession): Promise<void> {
  session.pause?.()
  await session.disableWake?.().catch(() => undefined)
}
onRevokedHere(() => void opening?.then(stopRevoked).catch(() => undefined))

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
  if (inFront && $revokedHere.get()) return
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

/** A new account's inbox, made before the shared session: this phone's identity makes it, the key guards it. */
export function makeInboxWithRecoveryKey(recovery: RecoveryIdentity): Promise<string> {
  return messagingAdapter().makeInboxWithRecovery(recovery, { getToken: fetchMessagingToken, serverUrl: XMTP_URL })
}

/**
 * Opens the account's inbox on a new phone by the recovery key, before the shared session: the inbox the account
 * binds (`expectedInboxId`), or with null the inbox the key guards. The shared session then opens it as usual.
 */
export function openInboxWithRecoveryKey(recovery: RecoveryIdentity, expectedInboxId: string | null): Promise<string> {
  return messagingAdapter().openInboxWithRecovery(recovery, expectedInboxId, {
    getToken: fetchMessagingToken,
    serverUrl: XMTP_URL,
  })
}

/** Signs `text` with the recovery key's identity, for the inbox binding on Lunko Edge. */
export function signWithRecoveryKey(recovery: RecoveryIdentity, text: string): Promise<Uint8Array> {
  return messagingAdapter().signWithRecoveryIdentity(recovery, text)
}

/** A phone joining an account by QR: its messaging address (device-link.ts). */
export function linkIdentityAddress(): Promise<string> {
  return messagingAdapter().linkIdentityAddress()
}

/** The joining phone signs its own addition to the account's inbox. */
export function signLinkText(text: string): Promise<string> {
  return messagingAdapter().signLinkText(text)
}

/** Until `until`: the inbox's recovery address once the joining phone's identity is in it, else null. */
export function waitForLinkedInbox(inboxId: string, until: number): Promise<string | null> {
  return messagingAdapter().waitForLinkedInbox(inboxId, { getToken: fetchMessagingToken, serverUrl: XMTP_URL }, until)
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
