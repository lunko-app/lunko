import { describe, expect, it } from '@jest/globals'

import type { MessagingText } from '@/adapters/messaging/port'

import { MAX_SHOWN, shownCap, withText, withTextUpTo } from './with-text'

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

describe('a chat the person scrolled up in', () => {
  it('keeps the newest hundred texts, and more once older ones were read', () => {
    const many = Array.from({ length: 150 }, (_, index) => text(`t${index}`, index * 1_000, false, `m${index}`))
    expect(many.reduce(withText, [])).toHaveLength(MAX_SHOWN)
    expect(many.reduce(withText, []).at(0)?.id).toBe('t50')
    const upTo = withTextUpTo(150)
    expect(many.reduce(upTo, [])).toHaveLength(150)
    // A limit below the chat's own never shows fewer than it.
    expect(many.reduce(withTextUpTo(10), [])).toHaveLength(MAX_SHOWN)
  })
})

describe('what an open chat keeps', () => {
  const many = (from: number, count: number) =>
    Array.from({ length: count }, (_, index) =>
      text(`t${from + index}`, (from + index) * 1_000, false, `m${from + index}`),
    )

  it('keeps as many texts as it opened with from memory, and every page read since', () => {
    // Opened again with 246 texts kept in memory: a new text drops only the oldest one, and the next older
    // read brings it back, as that read starts at the oldest text shown.
    let texts = many(1000, 246)
    const openedWith = texts.length
    texts = withTextUpTo(shownCap(false, openedWith))(texts, text('t1246', 1_246_000, false, 'new'))
    expect(texts).toHaveLength(246)
    expect(texts[0]?.id).toBe('t1001')
    // The person scrolls to the oldest; a page comes back: 49 older texts and the oldest shown one again.
    texts = [...many(952, 49), text('t1001', 1_001_000, false, 'm1001')].reduce(
      withTextUpTo(shownCap(true, openedWith)),
      texts,
    )
    expect(texts).toHaveLength(295)
    expect(texts[0]?.id).toBe('t952')
  })

  it('drops nothing above the pages read when new texts come', () => {
    // A hundred shown, one older page read; then three new texts. The next older read starts below t51.
    let texts = many(100, 100)
    texts = [...many(51, 49), text('t100', 100_000, false, 'm100')].reduce(withTextUpTo(shownCap(true, 100)), texts)
    for (const id of [200, 201, 202])
      texts = withTextUpTo(shownCap(true, 100))(texts, text(`t${id}`, id * 1_000, false, 'new'))
    expect(texts).toHaveLength(152)
    expect(texts[0]?.id).toBe('t51')
  })

  it('keeps the newest hundred before any older text was read', () => {
    expect(shownCap(false, 12)).toBe(MAX_SHOWN)
    expect(shownCap(false, 246)).toBe(246)
    expect(many(0, 150).reduce(withTextUpTo(shownCap(false, 0)), [])).toHaveLength(MAX_SHOWN)
  })
})
