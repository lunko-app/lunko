import { describe, expect, it } from '@jest/globals'

import type { MessagingText } from '@/adapters/messaging/xmtp'

import { forgetShownTexts, keepShownTexts, prefetchShownTexts, shownTexts } from './shown-chats'

const text = (id: string): MessagingText => ({
  conversationId: 'c',
  fromMe: false,
  id,
  peerInboxId: 'peer',
  senderInboxId: 'peer',
  sentAt: new Date(0),
  text: 'Hi',
})

describe('what a chat showed last in this run of the app', () => {
  it('shows again at once, per chat, and goes at account deletion', () => {
    expect(shownTexts('peer')).toEqual([])
    keepShownTexts('peer', [text('1'), text('2')])
    expect(shownTexts('peer').map((item) => item.id)).toEqual(['1', '2'])
    expect(shownTexts('other')).toEqual([])
    forgetShownTexts()
    expect(shownTexts('peer')).toEqual([])
  })

  it('reads the top chats into memory once, in order, and leaves a chat that shows something as it is', async () => {
    forgetShownTexts()
    keepShownTexts('open', [text('kept')])
    const read: string[] = []
    const at = (id: string, ms: number, mine?: Partial<MessagingText>): MessagingText => ({
      ...text(id),
      sentAt: new Date(ms),
      ...mine,
    })
    await prefetchShownTexts(['a', 'open', 'b', 'broken'], async (peer) => {
      read.push(peer)
      if (peer === 'broken') throw new Error('no copy')
      // A text of mine the server does not have yet shows from the outbox, not from here.
      return [at(`${peer}2`, 2), at(`${peer}1`, 1), at(`${peer}3`, 3, { delivery: 'sending', fromMe: true })]
    })
    expect(read).toEqual(['a', 'b', 'broken'])
    expect(shownTexts('a').map((item) => item.id)).toEqual(['a1', 'a2'])
    expect(shownTexts('open').map((item) => item.id)).toEqual(['kept'])
    expect(shownTexts('broken')).toEqual([])
    forgetShownTexts()
  })

  it('brings nothing back of an account that went while the texts were being read', async () => {
    forgetShownTexts()
    await prefetchShownTexts(['a', 'b'], async (peer) => {
      if (peer === 'a') forgetShownTexts()
      return [text(`${peer}1`)]
    })
    expect(shownTexts('a')).toEqual([])
    expect(shownTexts('b')).toEqual([])
  })
})
