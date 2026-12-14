import { describe, expect, it } from '@jest/globals'

import type { MessagingText } from '@/adapters/messaging/port'

import { withText } from './with-text'

const text = (id: string, at: number, fromMe: boolean, words: string, delivery?: 'sending'): MessagingText => ({
  conversationId: 'c',
  fromMe,
  id,
  peerInboxId: 'peer',
  senderInboxId: fromMe ? 'me' : 'peer',
  sentAt: new Date(at),
  text: words,
  ...(delivery ? { delivery } : {}),
})

describe('a text joining the chat', () => {
  it("lets the server's copy of my text take the place of the phone's, at the server's time", () => {
    // The phone stamped my question when I tapped send; the answer came while it waited to go out.
    let texts = withText([], text('q', 1_000, true, 'Are you coming?'))
    texts = withText(texts, text('a', 4_000, false, "I'm here"))
    expect(texts.map((item) => item.text)).toEqual(['Are you coming?', "I'm here"])
    // The server took it at second 9: it moves below the answer, as on the other phone.
    texts = withText(texts, text('q', 9_000, true, 'Are you coming?'))
    expect(texts.map((item) => item.text)).toEqual(["I'm here", 'Are you coming?'])
    expect(texts).toHaveLength(2)
  })

  it('never lets a copy that says "not sent yet" replace one the server has', () => {
    const sent = withText([], text('q', 9_000, true, 'Hi'))
    expect(withText(sent, text('q', 1_000, true, 'Hi', 'sending'))).toBe(sent)
  })

  it('keeps the same list for the same copy', () => {
    const texts = withText([], text('a', 1_000, false, 'Hi'))
    expect(withText(texts, text('a', 1_000, false, 'Hi'))).toBe(texts)
  })
})
