import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals'

import type { MessagingSession, MessagingText } from '@/adapters/messaging/xmtp'

import {
  $outbox,
  adoptIntoOutbox,
  deleteFromOutbox,
  deliveredFromOutbox,
  forgetOutbox,
  onSentFromOutbox,
  outboxOf,
  recoverIntoOutbox,
  retryFromOutbox,
  sendFromOutbox,
  sendOnceFromOutbox,
  setOutboxTimeoutForTests,
} from './outbox'
import { forgetShownTexts, shownTexts } from './shown-chats'

const PEER = 'peer'
const TIMEOUT = 1_000

/** A fake library: what it kept, what it sent, in order; each publish can be held or made to fail. */
function fakeLibrary() {
  const kept = new Map<string, string>()
  const published: string[] = []
  const publishedIds: string[] = []
  /** Texts the library keeps again under a new id before it sends them (a new device in the chat). */
  const keepsAgain = new Set<string>()
  const fail = new Set<string>()
  const hold = new Map<string, () => void>()
  const deleted: string[] = []
  /** Ids the library will not cancel (it is handing them to the server). */
  const refuse = new Set<string>()
  let holdDelete: Promise<void> | null = null
  const unsent: MessagingText[] = []
  let unsentReads = 0
  let holdNext = false
  let holdPrepare: Promise<void> | null = null
  let count = 0
  const session = {
    inboxId: 'me',
    async deleteText(_peer: string, id: string) {
      if (holdDelete) await holdDelete
      if (refuse.has(id)) throw new Error('Message is being published')
      deleted.push(id)
    },
    async unsentTexts() {
      unsentReads += 1
      return unsent
    },
    async prepareText(_peer: string, text: string) {
      if (holdPrepare) await holdPrepare
      count += 1
      const id = `m${count}`
      kept.set(id, text)
      return id
    },
    async publishText(peer: string, keptId: string, keptAgain?: (id: string) => void): Promise<MessagingText | null> {
      let id = keptId
      const text = kept.get(id) ?? ''
      if (keepsAgain.has(text)) {
        kept.delete(id)
        count += 1
        id = `m${count}`
        kept.set(id, text)
        keptAgain?.(id)
      }
      if (holdNext) {
        holdNext = false
        await new Promise<void>((resolve) => hold.set(text, resolve))
      }
      if (fail.has(text)) throw new Error('no network')
      published.push(text)
      publishedIds.push(id)
      return { conversationId: 'c', fromMe: true, id, peerInboxId: peer, senderInboxId: 'me', sentAt: new Date(), text }
    },
    async sendText(_peer: string, text: string) {
      if (fail.has(text)) throw new Error('no network')
      published.push(text)
      count += 1
      return `d${count}`
    },
  }
  return {
    deleted,
    /** Every cancel waits until the returned function is called. */
    holdDeletes: () => {
      let release: () => void = () => undefined
      holdDelete = new Promise<void>((resolve) => {
        release = () => {
          holdDelete = null
          resolve()
        }
      })
      return () => release()
    },
    refuse,
    fail,
    hold,
    holdNextPublish: () => {
      holdNext = true
    },
    /** Every keep waits until the returned function is called. */
    holdPrepares: () => {
      let release: () => void = () => undefined
      holdPrepare = new Promise<void>((resolve) => {
        release = () => {
          holdPrepare = null
          resolve()
        }
      })
      return () => release()
    },
    kept,
    keepsAgain,
    publishedIds,
    unsent,
    unsentReads: () => unsentReads,
    published,
    session: () => Promise.resolve(session as unknown as MessagingSession),
    sessionWithoutPrepare: () =>
      Promise.resolve({ inboxId: 'me', sendText: session.sendText } as unknown as MessagingSession),
  }
}

const shown = () => outboxOf($outbox.get(), PEER).map((text) => `${text.text}:${text.delivery}`)

/** A text of mine from yesterday that the library gave up on, as a read after a start finds it. */
const unsentText = (id: string, text: string): MessagingText => ({
  conversationId: 'c',
  delivery: 'failed',
  fromMe: true,
  id,
  peerInboxId: PEER,
  senderInboxId: 'me',
  sentAt: new Date(Date.now() - 86_400_000),
  text,
})

async function settle() {
  for (let i = 0; i < 20; i += 1) await Promise.resolve()
}

describe('texts on their way out', () => {
  beforeEach(() => {
    jest.useFakeTimers()
    setOutboxTimeoutForTests(TIMEOUT)
    forgetOutbox()
    forgetShownTexts()
  })
  afterEach(() => {
    jest.useRealTimers()
  })

  it('shows a text at once as on its way, keeps it on the phone, then sends it and hands the sent copy over', async () => {
    const library = fakeLibrary()
    const sent: string[] = []
    const stop = onSentFromOutbox((text) => sent.push(`${text.id}:${text.text}`))
    const kept = sendFromOutbox(PEER, 'Hi', library.session)
    expect(shown()).toEqual(['Hi:sending'])
    await kept
    expect(library.kept.get('m1')).toBe('Hi')
    await settle()
    expect(library.published).toEqual(['Hi'])
    expect(shown()).toEqual([])
    expect(sent).toEqual(['m1:Hi'])
    // A closed chat that opens again shows it from memory at once.
    expect(shownTexts(PEER).map((text) => text.text)).toEqual(['Hi'])
    stop()
  })

  it('loses no text when two in a row do not go out, and puts none back anywhere', async () => {
    const library = fakeLibrary()
    library.fail.add('A')
    library.fail.add('B')
    void sendFromOutbox(PEER, 'A', library.session)
    void sendFromOutbox(PEER, 'B', library.session)
    await settle()
    // Both are kept on the phone; the first says it did not go out, the second waits behind it.
    expect([...library.kept.values()]).toEqual(['A', 'B'])
    expect(shown()).toEqual(['A:failed', 'B:sending'])
    expect(library.published).toEqual([])
  })

  it('never sends a later text before one that did not go out', async () => {
    const library = fakeLibrary()
    library.fail.add('tomorrow, not today')
    void sendFromOutbox(PEER, 'tomorrow, not today', library.session)
    void sendFromOutbox(PEER, "I'll pay you back", library.session)
    await settle()
    expect(library.published).toEqual([])
    expect(shown()).toEqual(['tomorrow, not today:failed', "I'll pay you back:sending"])

    library.fail.delete('tomorrow, not today')
    retryFromOutbox(PEER, outboxOf($outbox.get(), PEER)[0].id)
    expect(shown()[0]).toBe('tomorrow, not today:sending')
    await settle()
    expect(library.published).toEqual(['tomorrow, not today', "I'll pay you back"])
    expect(shown()).toEqual([])
  })

  it('follows a text the library keeps again before a new device: it goes under its new id, after "Try again" too', async () => {
    const library = fakeLibrary()
    const sent: string[] = []
    const stop = onSentFromOutbox((text) => sent.push(`${text.id}:${text.text}`))
    library.keepsAgain.add('Hi')
    library.fail.add('Hi')
    void sendFromOutbox(PEER, 'Hi', library.session)
    await settle()
    expect(shown()).toEqual(['Hi:failed'])
    expect([...library.kept.entries()]).toEqual([['m2', 'Hi']])

    library.keepsAgain.delete('Hi')
    library.fail.delete('Hi')
    retryFromOutbox(PEER, outboxOf($outbox.get(), PEER)[0].id)
    await settle()
    expect(library.publishedIds).toEqual(['m2'])
    expect(shown()).toEqual([])
    expect(sent).toEqual(['m2:Hi'])
    stop()
  })

  it('shows a text the server does not answer for as not sent, and takes a late answer as sent, once', async () => {
    const library = fakeLibrary()
    library.holdNextPublish()
    void sendFromOutbox(PEER, 'Are you coming?', library.session)
    await settle()
    expect(shown()).toEqual(['Are you coming?:sending'])
    jest.advanceTimersByTime(TIMEOUT)
    await settle()
    expect(shown()).toEqual(['Are you coming?:failed'])

    // "Try again" while the first attempt still runs waits for that attempt: nothing goes out twice.
    retryFromOutbox(PEER, outboxOf($outbox.get(), PEER)[0].id)
    library.hold.get('Are you coming?')?.()
    await settle()
    expect(library.published).toEqual(['Are you coming?'])
    expect(shown()).toEqual([])
  })

  it('outlives the chat screen: a text keeps going while nobody shows it', async () => {
    const library = fakeLibrary()
    void sendFromOutbox(PEER, 'See you', library.session)
    // No screen subscribed at all.
    await settle()
    expect(library.published).toEqual(['See you'])
  })

  it('takes in a text the phone kept but never sent (the app was closed) and sends it', async () => {
    const library = fakeLibrary()
    library.kept.set('old-1', 'sent before the app closed')
    const earlier: MessagingText = {
      conversationId: 'c',
      delivery: 'sending',
      fromMe: true,
      id: 'old-1',
      peerInboxId: PEER,
      senderInboxId: 'me',
      sentAt: new Date(1_000),
      text: 'sent before the app closed',
    }
    adoptIntoOutbox(earlier, library.session)
    adoptIntoOutbox(earlier, library.session)
    expect(shown()).toEqual(['sent before the app closed:sending'])
    await settle()
    expect(library.published).toEqual(['sent before the app closed'])
    // A late copy that still says "not sent" never brings it back.
    adoptIntoOutbox(earlier, library.session)
    expect(shown()).toEqual([])
  })

  it('leaves one the library gave up on as not sent, with "Try again"', async () => {
    const library = fakeLibrary()
    library.kept.set('old-2', 'gave up')
    adoptIntoOutbox(
      {
        conversationId: 'c',
        delivery: 'failed',
        fromMe: true,
        id: 'old-2',
        peerInboxId: PEER,
        senderInboxId: 'me',
        sentAt: new Date(1_000),
        text: 'gave up',
      },
      library.session,
    )
    await settle()
    expect(shown()).toEqual(['gave up:failed'])
    expect(library.published).toEqual([])
  })

  it('lets a text go when the server copy arrives first, and the ones after it go on', async () => {
    const library = fakeLibrary()
    library.holdNextPublish()
    void sendFromOutbox(PEER, 'first', library.session)
    void sendFromOutbox(PEER, 'second', library.session)
    await settle()
    deliveredFromOutbox({
      conversationId: 'c',
      fromMe: true,
      id: 'm1',
      peerInboxId: PEER,
      senderInboxId: 'me',
      sentAt: new Date(),
      text: 'first',
    })
    expect(shown()).toEqual(['second:sending'])
    library.hold.get('first')?.()
    await settle()
    expect(library.published).toEqual(['first', 'second'])
    expect(shown()).toEqual([])
  })

  it('sends in one step where the library cannot keep a text first', async () => {
    const library = fakeLibrary()
    await sendFromOutbox(PEER, 'Hello', library.sessionWithoutPrepare)
    await settle()
    expect(library.published).toEqual(['Hello'])
    expect(shown()).toEqual([])
  })

  it('shows the texts after one it could not keep as not sent at once, so nothing waits on them', async () => {
    let open = false
    const pending: { refuse?: (error: Error) => void } = {}
    const library = fakeLibrary()
    const session = () =>
      open
        ? library.session()
        : new Promise<MessagingSession>((_resolve, reject) => {
            pending.refuse = reject
          })
    const one = sendFromOutbox(PEER, 'one', session)
    const two = sendFromOutbox(PEER, 'two', session)
    await settle()
    expect(shown()).toEqual(['one:sending', 'two:sending'])
    pending.refuse?.(new Error('no chat yet'))
    await expect(one).rejects.toThrow('no chat yet')
    // Whoever waits on the second text hears it too: the field, a card's button, a spinner.
    await expect(two).rejects.toThrow('no chat yet')
    expect(shown()).toEqual(['one:failed', 'two:failed'])
    // A text sent now waits for them, as not sent, and says so at once.
    await expect(sendFromOutbox(PEER, 'three', session)).rejects.toThrow()
    expect(shown()).toEqual(['one:failed', 'two:failed', 'three:failed'])
    expect(library.kept.size).toBe(0)
    open = true
    // One "Try again", on any of them, sends them all, in order.
    retryFromOutbox(PEER, outboxOf($outbox.get(), PEER)[2].id)
    await settle()
    expect([...library.kept.values()]).toEqual(['one', 'two', 'three'])
    expect(library.published).toEqual(['one', 'two', 'three'])
    expect(shown()).toEqual([])
  })

  it('keeps and sends a card it could not keep once, however often "Try again" is tapped', async () => {
    let open = false
    const library = fakeLibrary()
    const session = () => (open ? library.session() : Promise.reject(new Error('no chat yet')))
    await expect(sendFromOutbox(PEER, 'hello', session)).rejects.toThrow('no chat yet')
    await expect(sendFromOutbox(PEER, 'lunko://asset/MINT', session)).rejects.toThrow()
    expect(shown()).toEqual(['hello:failed', 'lunko://asset/MINT:failed'])
    open = true
    const card = outboxOf($outbox.get(), PEER)[1].id
    retryFromOutbox(PEER, card)
    retryFromOutbox(PEER, card)
    await settle()
    expect([...library.kept.values()]).toEqual(['hello', 'lunko://asset/MINT'])
    expect(library.published).toEqual(['hello', 'lunko://asset/MINT'])
    expect(shown()).toEqual([])
  })

  it('never queues a second copy of a card sent again from a sheet: it tries the first one again', async () => {
    let open = false
    const library = fakeLibrary()
    const session = () => (open ? library.session() : Promise.reject(new Error('no chat yet')))
    const ask = 'lunko://wallet-ask'
    await expect(sendOnceFromOutbox(PEER, ask, session)).rejects.toThrow('no chat yet')
    await expect(sendOnceFromOutbox(PEER, ask, session)).rejects.toThrow('no chat yet')
    expect(shown()).toEqual([`${ask}:failed`])
    open = true
    const sent = sendOnceFromOutbox(PEER, ask, session)
    // On its way now: one more tap waits on the same card.
    const again = sendOnceFromOutbox(PEER, ask, session)
    expect(shown()).toEqual([`${ask}:sending`])
    await expect(sent).resolves.toBeUndefined()
    await expect(again).resolves.toBeUndefined()
    await settle()
    expect(library.published).toEqual([ask])
    expect(shown()).toEqual([])
  })

  it('deletes one the library gave up on, and the texts after it go on', async () => {
    const library = fakeLibrary()
    const yesterday: MessagingText = {
      conversationId: 'c',
      delivery: 'failed',
      fromMe: true,
      id: 'old',
      peerInboxId: PEER,
      senderInboxId: 'me',
      sentAt: new Date(Date.now() - 86_400_000),
      text: 'yesterday',
    }
    adoptIntoOutbox(yesterday, library.session)
    await sendFromOutbox(PEER, 'today', library.session)
    await settle()
    expect(shown()).toEqual(['yesterday:failed', 'today:sending'])
    expect(library.published).toEqual([])
    deleteFromOutbox(PEER, outboxOf($outbox.get(), PEER)[0].id)
    await settle()
    // The phone forgets it (one the server never had is cancelled), and today's text goes out.
    expect(library.deleted).toEqual(['old'])
    expect(library.published).toEqual(['today'])
    expect(shown()).toEqual([])
    // A read that still finds it never brings it back.
    adoptIntoOutbox(yesterday, library.session)
    expect(shown()).toEqual([])
  })

  it('deletes a text that was never kept without asking the library, and the rest wait for "Try again"', async () => {
    let open = false
    const library = fakeLibrary()
    const session = () => (open ? library.session() : Promise.reject(new Error('no chat yet')))
    await expect(sendFromOutbox(PEER, 'one', session)).rejects.toThrow()
    await expect(sendFromOutbox(PEER, 'two', session)).rejects.toThrow()
    open = true
    deleteFromOutbox(PEER, outboxOf($outbox.get(), PEER)[0].id)
    await settle()
    expect(library.deleted).toEqual([])
    expect(shown()).toEqual(['two:failed'])
    retryFromOutbox(PEER, outboxOf($outbox.get(), PEER)[0].id)
    await settle()
    expect(library.published).toEqual(['two'])
  })

  it('takes back a deleted text whose keep ends late, so it never goes out after a restart', async () => {
    const library = fakeLibrary()
    const release = library.holdPrepares()
    void sendFromOutbox(PEER, 'late', library.session)
    await settle()
    jest.advanceTimersByTime(TIMEOUT + 1)
    await settle()
    expect(shown()).toEqual(['late:failed'])
    deleteFromOutbox(PEER, outboxOf($outbox.get(), PEER)[0].id)
    expect(shown()).toEqual([])
    release()
    await settle()
    expect(library.deleted).toEqual(['m1'])
    expect(library.published).toEqual([])
  })

  it('never offers to delete a text the library is handing to the server: it stays and goes out', async () => {
    const library = fakeLibrary()
    library.holdNextPublish()
    void sendFromOutbox(PEER, 'late', library.session)
    await settle()
    jest.advanceTimersByTime(TIMEOUT + 1)
    await settle()
    expect(shown()).toEqual(['late:failed'])
    expect(outboxOf($outbox.get(), PEER)[0].cancellable).toBe(false)
    deleteFromOutbox(PEER, outboxOf($outbox.get(), PEER)[0].id)
    await settle()
    // Nothing is hidden: the library cannot take it back, and the server takes it late.
    expect(library.deleted).toEqual([])
    expect(shown()).toEqual(['late:failed'])
    library.hold.get('late')?.()
    await settle()
    expect(library.published).toEqual(['late'])
    expect(shown()).toEqual([])
  })

  it('offers no "Delete" for a text handed to the server once, even after the library reported a failure', async () => {
    const library = fakeLibrary()
    library.holdNextPublish()
    library.fail.add('late')
    void sendFromOutbox(PEER, 'late', library.session)
    await settle()
    jest.advanceTimersByTime(TIMEOUT + 1)
    await settle()
    library.hold.get('late')?.()
    await settle()
    // The library keeps such a text on its way until the server answers, and sends it once it can.
    expect(shown()).toEqual(['late:failed'])
    expect(outboxOf($outbox.get(), PEER)[0].cancellable).toBe(false)
    deleteFromOutbox(PEER, outboxOf($outbox.get(), PEER)[0].id)
    await settle()
    expect(library.deleted).toEqual([])
    expect(shown()).toEqual(['late:failed'])
    library.fail.delete('late')
    retryFromOutbox(PEER, outboxOf($outbox.get(), PEER)[0].id)
    await settle()
    expect(library.published).toEqual(['late'])
    expect(shown()).toEqual([])
  })

  it('sends nothing of the chat until the library has cancelled a deleted text', async () => {
    const library = fakeLibrary()
    adoptIntoOutbox(unsentText('old', 'yesterday'), library.session)
    await sendFromOutbox(PEER, 'today', library.session)
    await settle()
    const release = library.holdDeletes()
    expect(outboxOf($outbox.get(), PEER)[0].cancellable).toBe(true)
    deleteFromOutbox(PEER, outboxOf($outbox.get(), PEER)[0].id)
    await settle()
    expect(shown()).toEqual(['today:sending'])
    expect(library.published).toEqual([])
    release()
    await settle()
    expect(library.deleted).toEqual(['old'])
    expect(library.published).toEqual(['today'])
  })

  it('brings a text the library cannot cancel back as not sent, in its place, before the texts after it', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined)
    const library = fakeLibrary()
    library.refuse.add('old')
    adoptIntoOutbox(unsentText('old', 'yesterday'), library.session)
    await sendFromOutbox(PEER, 'today', library.session)
    await settle()
    deleteFromOutbox(PEER, outboxOf($outbox.get(), PEER)[0].id)
    await settle()
    expect(library.deleted).toEqual([])
    expect(shown()).toEqual(['yesterday:failed', 'today:sending'])
    expect(library.published).toEqual([])
    expect(warn).toHaveBeenCalledTimes(1)
    // "Delete" is not offered again: the library keeps it.
    expect(outboxOf($outbox.get(), PEER)[0].cancellable).toBe(false)
    // A read that still finds it does not add it twice.
    adoptIntoOutbox(unsentText('old', 'yesterday'), library.session)
    expect(shown()).toEqual(['yesterday:failed', 'today:sending'])
    warn.mockRestore()
  })

  it('after a start, takes in the texts every chat kept but never sent, once, without name messages', async () => {
    const library = fakeLibrary()
    const unsent = (id: string, peerInboxId: string, text: string, delivery: 'sending' | 'failed'): MessagingText => ({
      conversationId: `c-${peerInboxId}`,
      delivery,
      fromMe: true,
      id,
      peerInboxId,
      senderInboxId: 'me',
      sentAt: new Date(),
      text,
    })
    library.kept.set('u1', 'receipt')
    library.unsent.push(
      unsent('u1', PEER, 'receipt', 'sending'),
      unsent('u2', 'other', 'gave up', 'failed'),
      unsent('u3', PEER, 'NAME:Ann', 'sending'),
    )
    const shows = (text: MessagingText) => !text.text.startsWith('NAME:')
    await Promise.all([recoverIntoOutbox(library.session, shows), recoverIntoOutbox(library.session, shows)])
    await settle()
    expect(library.unsentReads()).toBe(1)
    expect(library.published).toEqual(['receipt'])
    expect(shown()).toEqual([])
    expect(outboxOf($outbox.get(), 'other').map((text) => `${text.text}:${text.delivery}`)).toEqual(['gave up:failed'])
  })

  it('forgets everything at account deletion', async () => {
    const library = fakeLibrary()
    library.fail.add('private')
    void sendFromOutbox(PEER, 'private', library.session)
    await settle()
    expect(shown()).toEqual(['private:failed'])
    forgetOutbox()
    expect(shown()).toEqual([])
    expect($outbox.get().size).toBe(0)
  })
})
