import { atom } from 'nanostores'

import type { MessagingSession, MessagingText } from '@/adapters/messaging/xmtp'
import { keepSentText } from '@/features/chats/data-access/shown-chats'

// Texts on their way out, for every chat of this run of the app. The messaging library keeps each
// text in the phone's encrypted database the moment it is sent (`prepareText`), so a text survives the
// chat being closed and the app being closed; this module only hands them to the server one after
// another, per chat, and says how each one is doing.
//
// A text the server did not take in time shows as not sent, with "Try again" and "Delete". The texts
// after it in the same chat wait, so they never arrive before it; one "Try again" sends every text of
// the chat that did not go out, in order. A text is never put back into the field.
//
// A text that could not even be kept on the phone (the first text of a new chat without a network,
// for example) stops the ones after it the same way: they show as not sent at once, so nothing waits
// on them, and nothing shows the clock of a text that is not on the phone.

/** How long keeping a text, or handing it to the server, may take before it shows as not sent. */
export const SEND_TIMEOUT_MS = 20_000

export type OutboxState = 'sending' | 'failed'

/** A text on its way out, as the chat shows it: its id is its place in the outbox until the server has it. */
export type OutboxText = MessagingText & {
  delivery: OutboxState
  /**
   * "Delete" can still cancel it: the library was never asked to hand it to the server. Once it was, the
   * library keeps it on its way until the server answers (even with no network, and after it reported a
   * failure), cannot take it back, and sends it when the network is back.
   */
  cancellable: boolean
}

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
  /** "Delete" was tapped: a keep or a send that still ends well is taken back. */
  dropped: boolean
  /** The library was asked to send it, or refused to cancel it: "Delete" is no longer offered. */
  handedOver: boolean
}

const EMPTY: readonly OutboxText[] = []
const entries = new Map<string, Entry[]>()
/** Texts that went out in this run: a late copy that still says "not sent" never brings one back. */
const sentIds = new Set<string>()
/** Texts deleted in this run: a read that still finds one never brings it back. */
const droppedIds = new Set<string>()
const sentListeners = new Set<SentListener>()
const keeping = new Set<string>()
const publishingTo = new Set<string>()
let count = 0
let timeoutMs = SEND_TIMEOUT_MS

export const $outbox = atom<ReadonlyMap<string, readonly OutboxText[]>>(new Map())

function view(entry: Entry): OutboxText {
  return {
    cancellable: !entry.handedOver,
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

/** Kept on the phone, or about to go out in one step: not waiting to be kept. */
function isKept(entry: Entry) {
  return entry.id !== null || entry.direct
}

/** A text that could not be kept: the ones sent after it cannot be kept before it. */
function blocksKeeping(entry: Entry) {
  return entry.state === 'failed' && !isKept(entry)
}

/** Takes back a text that was deleted after it was kept or sent after all. */
function takeBack(entry: Entry, id: string) {
  if (droppedIds.has(id)) return
  droppedIds.add(id)
  void entry
    .session()
    .then((session) => session.deleteText?.(entry.peerInboxId, id))
    .catch((error: unknown) => console.warn('[outbox] deleted text not taken back:', String(error)))
}

/** The server has the text: it leaves the outbox and the chat shows the copy that was sent. */
function settleSent(entry: Entry, sent: MessagingText | null) {
  if (entry.dropped) {
    // Deleted while it was on its way, and the server took it after all. The library can only queue a
    // deletion that goes out with the chat's next message; the other person may already have the text.
    const id = sent?.id ?? entry.id
    if (id) {
      droppedIds.delete(id)
      takeBack(entry, id)
    }
    return
  }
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
      if (entry.dropped) {
        if (id !== null) takeBack(entry, id)
        return
      }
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

/**
 * Keeps each text of the chat on the phone, in order. A text that could not be kept shows as not sent,
 * and so does every text after it that is not kept yet: each says so to whoever waits on it.
 */
function keepNext(peerInboxId: string) {
  if (keeping.has(peerInboxId)) return
  keeping.add(peerInboxId)
  void (async () => {
    try {
      for (;;) {
        const next = entries.get(peerInboxId)?.find((entry) => !isKept(entry))
        if (!next || next.state === 'failed') return
        try {
          await within(next.preparing ?? prepareOnce(next))
        } catch (error) {
          // Gone meanwhile (forgotten, deleted, or the server copy came): the ones after it go on.
          if (!isQueued(next) || isKept(next)) continue
          const list = entries.get(peerInboxId) ?? []
          for (const entry of list.slice(list.indexOf(next))) {
            if (isKept(entry) || entry.state === 'failed') continue
            entry.state = 'failed'
            entry.kept.settle(error)
          }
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
  entry.handedOver = true
  const run = (async () => {
    const session = await entry.session()
    if (entry.direct || !session.publishText || entry.id === null) {
      const id = await session.sendText(entry.peerInboxId, entry.text)
      entry.id = id
      return { ...view(entry), id }
    }
    // Kept again before a new device of the chat (new-devices.ts): "Try again" and "Delete" use the new id.
    return session.publishText(entry.peerInboxId, entry.id, (id) => {
      entry.id = id
    })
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
        if (!head || head.state === 'failed' || !isKept(head)) return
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
  const list = entries.get(peerInboxId) ?? []
  const entry: Entry = {
    direct: false,
    dropped: false,
    handedOver: false,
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
  entries.set(peerInboxId, [...list, entry])
  // An earlier text of the chat could not be kept: this one waits for it, as not sent, with "Try again".
  if (list.some(blocksKeeping)) {
    entry.state = 'failed'
    entry.kept.settle(new Error('An earlier text of this chat did not go out.'))
  }
  emit()
  keepNext(peerInboxId)
  return entry.kept.promise
}

/**
 * "Try again" on a text that did not go out (by the id the chat draws it under): every text of the chat
 * that did not go out goes again, in the order they were sent. The texts before it have to go first
 * anyway; one the person no longer wants is deleted instead.
 */
export function retryFromOutbox(peerInboxId: string, key: string): void {
  const entry = entries.get(peerInboxId)?.find((item) => item.key === key)
  if (!entry || entry.state !== 'failed') return
  retryChat(peerInboxId)
}

/** Every text of the chat that did not go out goes again; one not kept yet can be waited on afresh. */
function retryChat(peerInboxId: string) {
  for (const item of entries.get(peerInboxId) ?? []) {
    if (item.state !== 'failed') continue
    item.state = 'sending'
    if (!isKept(item)) item.kept = deferred()
  }
  emit()
  keepNext(peerInboxId)
  publishNext(peerInboxId)
}

/**
 * Sends a card a sheet may send again (a wallet ask on a second tap) at most once: while the same card
 * is in the chat's outbox, nothing new is queued. One on its way is waited on; one that did not go out
 * goes again, as with "Try again", and is waited on like a first send.
 */
export function sendOnceFromOutbox(peerInboxId: string, text: string, session: SessionSource, senderInboxId = '') {
  const queued = entries.get(peerInboxId)?.find((entry) => entry.text === text)
  if (!queued) return sendFromOutbox(peerInboxId, text, session, senderInboxId)
  if (queued.state === 'failed') retryChat(peerInboxId)
  return queued.kept.promise
}

/**
 * "Delete" on a text that did not go out: it leaves the chat, and the phone forgets it (a text the
 * server never had is cancelled, not sent). The texts after it go on once the library has cancelled
 * it. One the library was asked to send stays: it cannot be cancelled and goes when the network is back.
 */
export function deleteFromOutbox(peerInboxId: string, key: string): void {
  const list = entries.get(peerInboxId) ?? []
  const at = list.findIndex((item) => item.key === key)
  const entry = list[at]
  if (!entry || entry.state !== 'failed' || entry.handedOver) return
  entry.dropped = true
  entries.set(
    peerInboxId,
    list.filter((item) => item !== entry),
  )
  emit()
  if (entry.id === null) {
    keepNext(peerInboxId)
    publishNext(peerInboxId)
    return
  }
  cancelThenGoOn(entry, entry.id, at)
}

/**
 * Asks the library to cancel a deleted text it kept. Nothing of the chat goes out meanwhile: a send
 * could take the text along. A text the library cannot cancel comes back to the chat, as not sent, in
 * its place and without "Delete", so the chat never hides a text that may still arrive.
 */
function cancelThenGoOn(entry: Entry, id: string, at: number) {
  const peerInboxId = entry.peerInboxId
  const paused = !publishingTo.has(peerInboxId)
  if (paused) publishingTo.add(peerInboxId)
  droppedIds.add(id)
  void entry
    .session()
    .then((session) => session.deleteText?.(peerInboxId, id))
    .catch((error: unknown) => {
      console.warn('[outbox] deleted text not cancelled:', String(error))
      droppedIds.delete(id)
      entry.dropped = false
      entry.handedOver = true
      const list = entries.get(peerInboxId) ?? []
      entries.set(peerInboxId, [...list.slice(0, at), entry, ...list.slice(at)])
      emit()
    })
    .finally(() => {
      if (paused) publishingTo.delete(peerInboxId)
      keepNext(peerInboxId)
      publishNext(peerInboxId)
    })
}

/**
 * A text of mine the phone keeps but the server does not have, read from the chat (sent before the
 * app was closed, for example): it joins the outbox, and goes out unless the library gave up on it.
 */
export function adoptIntoOutbox(text: MessagingText, session: SessionSource): void {
  const peerInboxId = text.peerInboxId
  if (!text.fromMe || !text.delivery || !peerInboxId || sentIds.has(text.id) || droppedIds.has(text.id)) return
  const list = entries.get(peerInboxId) ?? []
  // Already here, or a text sent from here that is being kept right now and gets this id in a moment.
  if (list.some((entry) => entry.id === text.id || (entry.id === null && entry.text === text.text))) return
  count += 1
  const entry: Entry = {
    direct: false,
    dropped: false,
    handedOver: false,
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

let recovery: Promise<void> | null = null

/**
 * After a start, once: the texts of mine the phone kept but the server does not have, in every chat
 * (the app was closed or stopped before they went). They join the outbox and go out, unless the library
 * gave up on them; `shows` leaves out texts the chat never draws. Resolves once they are in; a read that
 * failed is tried again at the next call.
 */
export function recoverIntoOutbox(session: SessionSource, shows: (text: MessagingText) => boolean): Promise<void> {
  if (recovery) return recovery
  const run = (async () => {
    const open = await session()
    const unsent = (await open.unsentTexts?.()) ?? []
    for (const text of unsent) if (shows(text)) adoptIntoOutbox(text, session)
  })()
  recovery = run
  run.catch(() => {
    if (recovery === run) recovery = null
  })
  return run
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
  droppedIds.clear()
  recovery = null
  emit()
}

/** Tests only: a shorter wait. */
export function setOutboxTimeoutForTests(ms: number): void {
  timeoutMs = ms
}
