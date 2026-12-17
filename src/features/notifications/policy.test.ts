import { expect, it } from '@jest/globals'
import type { ChatSummary } from '@/adapters/messaging/port'

import { nextNotice } from './policy'

function chat(text: string, consent: ChatSummary['consent'] = 'allowed', peer = 'peer', fromMe = false): ChatSummary {
  return {
    consent,
    peerInboxId: peer,
    createdAt: new Date(1),
    last: {
      fromMe,
      text,
      id: 'text',
      sentAt: new Date(2000),
      peerInboxId: peer,
      conversationId: 'dm',
      senderInboxId: 'peer',
    },
  }
}
const state = { after: 1000, seen: {} }
const enabled = { money: true, lens: true }
it('silences requests, ignores own, old, read and blocked messages, and gives accepted messages precedence', () => {
  expect(nextNotice([chat('hello', 'unknown')], state, {}, enabled).notice).toBe('request')
  expect(nextNotice([chat('hello', 'unknown'), chat('message', 'allowed', 'other')], state, {}, enabled).notice).toBe(
    'message',
  )
  expect(
    nextNotice([chat('hidden', 'denied'), chat('out', 'allowed', 'me', true)], state, {}, enabled).notice,
  ).toBeNull()
  expect(nextNotice([chat('read')], state, { peer: 2000 }, enabled).notice).toBeNull()
  expect(nextNotice([chat('old')], { after: 2000, seen: {} }, {}, enabled).notice).toBeNull()
})
it('ignores hidden service messages and disabled features, even when enabled again later', () => {
  for (const value of [
    'lunko://hello?x',
    'lunko://name?n=test',
    'lunko://asset/solana/test',
    'lunko://paid/solana/test',
  ]) {
    const rows = [chat(value)]
    const first = nextNotice(rows, state, {}, { money: false, lens: false })
    expect(first.notice).toBeNull()
    expect(nextNotice(rows, { ...state, seen: first.seen }, {}, enabled).notice).toBeNull()
  }
})
