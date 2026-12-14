import { describe, expect, it } from '@jest/globals'

import type { ChatSummary, MessagingText } from '@/adapters/messaging/port'
import { type ChatLists, withNewText } from '@/features/chats/util/chat-list-update'

// A new text from the live stream updates only its own row of the chat list; anything the list cannot place by
// itself asks for a full read of the chats, as every text did before.

const at = (minute: number) => new Date(Date.UTC(2026, 11, 14, 10, minute))

function text(peer: string | null, minute: number, body = 'hi', id = `${peer}-${minute}`): MessagingText {
  return {
    conversationId: `c-${peer}`,
    fromMe: false,
    id,
    peerInboxId: peer,
    senderInboxId: peer ?? 'x',
    sentAt: at(minute),
    text: body,
  }
}

function chat(peer: string, minute: number | null, consent: ChatSummary['consent'] = 'allowed'): ChatSummary {
  return { consent, createdAt: at(0), last: minute === null ? null : text(peer, minute), peerInboxId: peer }
}

const lists = (): ChatLists => ({
  chats: [chat('a', 30), chat('b', 20), chat('c', 10)],
  requests: [chat('r', 5, 'unknown')],
})

describe('a new text in the chat list', () => {
  it('shows in its own row and moves that chat to the top; the other rows stay as they were', () => {
    const before = lists()
    const after = withNewText(before, text('c', 40, 'new'))
    expect(after?.chats.map((row) => row.peerInboxId)).toEqual(['c', 'a', 'b'])
    expect(after?.chats[0].last?.text).toBe('new')
    expect(after?.chats[1]).toBe(before.chats[0])
    expect(after?.chats[2]).toBe(before.chats[1])
    expect(after?.requests).toBe(before.requests)
  })

  it('keeps a chat in its place when the text is older than what the row shows', () => {
    const before = lists()
    expect(withNewText(before, text('a', 25))).toBe(before)
    expect(withNewText(before, { ...before.chats[0].last!, text: 'same id' })).toBe(before)
  })

  it('places a chat by its new text among older rows', () => {
    const after = withNewText(lists(), text('c', 25))
    expect(after?.chats.map((row) => row.peerInboxId)).toEqual(['a', 'c', 'b'])
  })

  it('changes no row for a name message', () => {
    const before = lists()
    expect(withNewText(before, text('b', 50, 'lunko://name?n=Olena'))).toBe(before)
  })

  it('asks for a full read for a new chat, a request or a text of no one-to-one chat', () => {
    expect(withNewText(lists(), text('new-person', 50))).toBeNull()
    expect(withNewText(lists(), text('r', 50))).toBeNull()
    expect(withNewText(lists(), text(null, 50))).toBeNull()
  })
})
