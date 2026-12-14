import { describe, expect, it } from '@jest/globals'

import type { MessagingText } from '@/adapters/messaging/xmtp'

import { forgetShownTexts, keepShownTexts, shownTexts } from './shown-chats'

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
})
