import { atom } from 'nanostores'

import type { MessagingSession, MessagingText } from '@/adapters/messaging/xmtp'
import { keepSentText } from '@/features/chats/data-access/shown-chats'

// Texts on their way out, for every chat of this run of the app. The messaging library keeps each
// text in the phone's encrypted database the moment it is sent (`prepareText`), so a text survives the
// chat being closed and the app being closed; this module only hands them to the server one after
// another, per chat, and says how each one is doing.
//
// A text the server did not take in time shows as not sent, with "Try again". The texts after it in
// the same chat wait, so they never arrive before it. A text is never put back into the field.

/** How long keeping a text, or handing it to the server, may take before it shows as not sent. */
export const SEND_TIMEOUT_MS = 20_000

export type OutboxState = 'sending' | 'failed'

/** A text on its way out, as the chat shows it: its id is its place in the outbox until the server has it. */
export type OutboxText = MessagingText & { delivery: OutboxState }

type SessionSource = () => Promise<MessagingSession>
type SentListener = (text: MessagingText) => void

interface Entry {
  /** Its place in the outbox; the chat draws it under this id while it is on its way. */
  key: string
  /** The library's id once the text is kept on the phone. */
  id: string | null
  peerInboxId: string
  senderInboxId: string
  text: string
  sentAt: Date
  state: OutboxState
  session: SessionSource
  /** A library without `prepareText`: the text goes out in one step and is not kept before. */
  direct: boolean
  preparing: Promise<string | null> | null
  publishing: Promise<MessagingText | null> | null
  kept: { promise: Promise<void>; settle: (error?: unknown) => void }
}

const EMPTY: readonly OutboxText[] = []
const entries = new Map<string, Entry[]>()
/** Texts that went out in this run: a late copy that still says "not sent" never brings one back. */
const sentIds = new Set<string>()
const sentListeners = new Set<SentListener>()
const keeping = new Set<string>()
const publishingTo = new Set<string>()
let count = 0
let timeoutMs = SEND_TIMEOUT_MS

export const $outbox = atom<ReadonlyMap<string, readonly OutboxText[]>>(new Map())

function view(entry: Entry): OutboxText {
  return {
    conversationId: '',
    delivery: entry.state,
    fromMe: true,
    id: entry.key,
    peerInboxId: entry.peerInboxId,
    senderInboxId: entry.senderInboxId,
    sentAt: entry.sentAt,
    text: entry.text,
  }
}

function emit() {
  $outbox.set(new Map([...entries].map(([peer, list]) => [peer, list.map(view)])))
}

/** The texts of the chat with `peerInboxId` that are on their way, in the order they were sent. */
export function outboxOf(outbox: ReadonlyMap<string, readonly OutboxText[]>, peerInboxId: string) {
  return outbox.get(peerInboxId) ?? EMPTY
}

function deferred() {
  let settle: (error?: unknown) => void = () => undefined
  const promise = new Promise<void>((resolve, reject) => {
    settle = (error) => (error === undefined ? resolve() : reject(error))
  })
  // Nobody may be waiting for it.
  promise.catch(() => undefined)
  let done = false
  return {
    promise,
    settle: (error?: unknown) => {
      if (done) return
      done = true
      settle(error)
    },
  }
}

function within<T>(work: Promise<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('The server did not answer in time.')), timeoutMs)
    work.then(
      (value) => {
        clearTimeout(timer)
        resolve(value)
      },
      (error: unknown) => {
        clearTimeout(timer)
        reject(error instanceof Error ? error : new Error(String(error)))
      },
    )
  })
}

function isQueued(entry: Entry) {
  return entries.get(entry.peerInboxId)?.includes(entry) ?? false
}

/** The server has the text: it leaves the outbox and the chat shows the copy that was sent. */
function settleSent(entry: Entry, sent: MessagingText | null) {
  const list = entries.get(entry.peerInboxId)
  if (!list?.includes(entry)) return
  const id = sent?.id ?? entry.id
  if (id) sentIds.add(id)
  entries.set(
    entry.peerInboxId,
    list.filter((item) => item !== entry),
  )
  entry.kept.settle()
  const copy: MessagingText = sent ?? { ...view(entry), id: id ?? entry.key }
  const { delivery: _delivery, ...shown } = copy as MessagingText
  keepSentText(entry.peerInboxId, shown)
  for (const listener of sentListeners) listener(shown)
  emit()
  publishNext(entry.peerInboxId)
}

function prepareOnce(entry: Entry): Promise<string | null> {
  const run = (async () => {
    const session = await entry.session()
    if (entry.senderInboxId === '') entry.senderInboxId = session.inboxId
    if (!session.prepareText) return null
    return session.prepareText(entry.peerInboxId, entry.text)
  })()
  entry.preparing = run
  run.then(
    (id) => {
      entry.preparing = null
      if (id === null) entry.direct = true
      else entry.id = id
      entry.kept.settle()
      if (!isQueued(entry)) return
      emit()
      publishNext(entry.peerInboxId)
    },
    () => {
      entry.preparing = null
    },
  )
  return run
}

/** Keeps each text of the chat on the phone, in order; a text that could not be kept stops the ones after it. */
function keepNext(peerInboxId: string) {
  if (keeping.has(peerInboxId)) return
  keeping.add(peerInboxId)
  void (async () => {
    try {
      for (;;) {
        const next = entries.get(peerInboxId)?.find((entry) => entry.id === null && !entry.direct)
        if (!next || next.state === 'failed') return
        try {
          await within(next.preparing ?? prepareOnce(next))
        } catch (error) {
          // Gone meanwhile (forgotten, or the server copy came): the ones after it go on.
          if (!isQueued(next) || next.id !== null || next.direct) continue
          next.state = 'failed'
          next.kept.settle(error)
          emit()
          return
        }
      }
    } finally {
      keeping.delete(peerInboxId)
    }
  })()
}

function publishOnce(entry: Entry): Promise<MessagingText | null> {
  const run = (async () => {
    const session = await entry.session()
    if (entry.direct || !session.publishText || entry.id === null) {
      const id = await session.sendText(entry.peerInboxId, entry.text)
      entry.id = id
      return { ...view(entry), id }
    }
    return session.publishText(entry.peerInboxId, entry.id)
  })()
  entry.publishing = run
  run.then(
    (sent) => settleSent(entry, sent),
    () => {
      if (entry.publishing === run) entry.publishing = null
    },
  )
  return run
}

/** Hands the chat's texts to the server one after another; a text that did not go out stops the ones after it. */
function publishNext(peerInboxId: string) {
  if (publishingTo.has(peerInboxId)) return
  publishingTo.add(peerInboxId)
  void (async () => {
    try {
      for (;;) {
        const head = entries.get(peerInboxId)?.[0]
        if (!head || head.state === 'failed' || (head.id === null && !head.direct)) return
        try {
          await within(head.publishing ?? publishOnce(head))
        } catch {
          // Gone meanwhile (the server copy came): the ones after it go on.
          if (!isQueued(head)) continue
          // Still on the phone; it goes out with "Try again", or by itself if the server takes it late.
          head.state = 'failed'
          emit()
          return
        }
      }
    } finally {
      publishingTo.delete(peerInboxId)
    }
  })()
}

/**
 * Sends `text` to the person of the chat. It shows in the chat at once and goes out in the background,
 * after the texts sent before it. Resolves once the text is kept on the phone; rejects when it could
 * not be kept, and the chat then shows it as not sent, with "Try again".
 */
export function sendFromOutbox(peerInboxId: string, text: string, session: SessionSource, senderInboxId = '') {
  count += 1
  const entry: Entry = {
    direct: false,
    id: null,
    key: `outbox:${count}`,
    kept: deferred(),
    peerInboxId,
    preparing: null,
    publishing: null,
    senderInboxId,
    sentAt: new Date(),
    session,
    state: 'sending',
    text,
  }
  entries.set(peerInboxId, [...(entries.get(peerInboxId) ?? []), entry])
  emit()
  keepNext(peerInboxId)
  return entry.kept.promise
}

/** "Try again" on a text that did not go out (by the id the chat draws it under). */
export function retryFromOutbox(peerInboxId: string, key: string): void {
  const entry = entries.get(peerInboxId)?.find((item) => item.key === key)
  if (!entry || entry.state !== 'failed') return
  entry.state = 'sending'
  emit()
  keepNext(peerInboxId)
  publishNext(peerInboxId)
}

/**
 * A text of mine the phone keeps but the server does not have, read from the chat (sent before the
 * app was closed, for example): it joins the outbox, and goes out unless the library gave up on it.
 */
export function adoptIntoOutbox(text: MessagingText, session: SessionSource): void {
  const peerInboxId = text.peerInboxId
  if (!text.fromMe || !text.delivery || !peerInboxId || sentIds.has(text.id)) return
  const list = entries.get(peerInboxId) ?? []
  // Already here, or a text sent from here that is being kept right now and gets this id in a moment.
  if (list.some((entry) => entry.id === text.id || (entry.id === null && entry.text === text.text))) return
  count += 1
  const entry: Entry = {
    direct: false,
    id: text.id,
    key: `outbox:${count}`,
    kept: deferred(),
    peerInboxId,
    preparing: null,
    publishing: null,
    senderInboxId: text.senderInboxId,
    sentAt: text.sentAt,
    session,
    state: text.delivery,
    text: text.text,
  }
  entry.kept.settle()
  const at = list.findIndex((item) => item.sentAt.getTime() > text.sentAt.getTime())
  entries.set(peerInboxId, at === -1 ? [...list, entry] : [...list.slice(0, at), entry, ...list.slice(at)])
  emit()
  publishNext(peerInboxId)
}

/** A copy of a text of mine that the server has (from the live reader or a read): it leaves the outbox. */
export function deliveredFromOutbox(text: MessagingText): void {
  if (!text.fromMe || text.delivery || !text.peerInboxId) return
  sentIds.add(text.id)
  const entry = entries.get(text.peerInboxId)?.find((item) => item.id === text.id)
  if (entry) settleSent(entry, text)
}

/** Every text that leaves the outbox because the server has it. */
export function onSentFromOutbox(listener: SentListener): () => void {
  sentListeners.add(listener)
  return () => sentListeners.delete(listener)
}

/** Account deletion: nothing waits to go out any more, and nothing of it stays in memory. */
export function forgetOutbox(): void {
  for (const list of entries.values()) for (const entry of list) entry.kept.settle(new Error('forgotten'))
  entries.clear()
  sentIds.clear()
  emit()
}

/** Tests only: a shorter wait. */
export function setOutboxTimeoutForTests(ms: number): void {
  timeoutMs = ms
}
