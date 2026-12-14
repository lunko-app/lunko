import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals'

import type { MessagingSession, MessagingText } from '@/adapters/messaging/xmtp'

import {
  $outbox,
  adoptIntoOutbox,
  deliveredFromOutbox,
  forgetOutbox,
  onSentFromOutbox,
  outboxOf,
  retryFromOutbox,
  sendFromOutbox,
  setOutboxTimeoutForTests,
} from './outbox'
import { forgetShownTexts, shownTexts } from './shown-chats'

const PEER = 'peer'
const TIMEOUT = 1_000

/** A fake library: what it kept, what it sent, in order; each publish can be held or made to fail. */
function fakeLibrary() {
  const kept = new Map<string, string>()
  const published: string[] = []
  const fail = new Set<string>()
  const hold = new Map<string, () => void>()
  let holdNext = false
  let count = 0
  const session = {
    inboxId: 'me',
    async prepareText(_peer: string, text: string) {
      count += 1
      const id = `m${count}`
      kept.set(id, text)
      return id
    },
    async publishText(peer: string, id: string): Promise<MessagingText | null> {
      const text = kept.get(id) ?? ''
      if (holdNext) {
        holdNext = false
        await new Promise<void>((resolve) => hold.set(text, resolve))
      }
      if (fail.has(text)) throw new Error('no network')
      published.push(text)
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
    fail,
    hold,
    holdNextPublish: () => {
      holdNext = true
    },
    kept,
    published,
    session: () => Promise.resolve(session as unknown as MessagingSession),
    sessionWithoutPrepare: () =>
      Promise.resolve({ inboxId: 'me', sendText: session.sendText } as unknown as MessagingSession),
  }
}

const shown = () => outboxOf($outbox.get(), PEER).map((text) => `${text.text}:${text.delivery}`)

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

  it('shows a text it could not keep as not sent, and stops the ones after it until "Try again"', async () => {
    let open = false
    const library = fakeLibrary()
    const session = () => (open ? library.session() : Promise.reject(new Error('no chat yet')))
    await expect(sendFromOutbox(PEER, 'one', session)).rejects.toThrow('no chat yet')
    void sendFromOutbox(PEER, 'two', session)
    await settle()
    expect(shown()).toEqual(['one:failed', 'two:sending'])
    expect(library.kept.size).toBe(0)
    open = true
    retryFromOutbox(PEER, outboxOf($outbox.get(), PEER)[0].id)
    await settle()
    expect([...library.kept.values()]).toEqual(['one', 'two'])
    expect(library.published).toEqual(['one', 'two'])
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
