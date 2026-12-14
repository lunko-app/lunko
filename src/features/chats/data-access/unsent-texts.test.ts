import { beforeEach, describe, expect, it, jest } from '@jest/globals'

import type { MessagingSession, MessagingText } from '@/adapters/messaging/xmtp'
import type { SendDraft } from '@/features/pay/data-access/pending-payments'

import { paidLink } from '../util/chat-links'
import { nameLink } from '../util/display-name'
import { $outbox, forgetOutbox, outboxOf } from './outbox'
import { forgetDraftOfDelivered, recoverUnsentTexts } from './unsent-texts'

const mockDrafts = new Map<string, SendDraft>()
jest.mock('@/features/pay/data-access/pending-payments', () => ({
  sendDrafts: {
    clear: (peer: string) => mockDrafts.delete(peer),
    get: (peer: string) => mockDrafts.get(peer),
  },
}))

const mockUnsent: MessagingText[] = []
jest.mock('@/features/messaging/data-access/shared-messaging', () => ({
  openSharedMessaging: async () =>
    ({
      inboxId: 'me',
      publishText: async () => null,
      unsentTexts: async () => mockUnsent,
    }) as unknown as MessagingSession,
}))

const PEER = 'peer'
const SIGNATURE = '5'.repeat(88)

function text(body: string, delivery?: 'sending' | 'failed'): MessagingText {
  return {
    conversationId: 'c',
    fromMe: true,
    id: `id-${body}-${delivery ?? 'sent'}`,
    peerInboxId: PEER,
    senderInboxId: 'me',
    sentAt: new Date(),
    text: body,
    ...(delivery ? { delivery } : {}),
  }
}

describe('a payment receipt and the texts kept on the phone', () => {
  beforeEach(() => {
    mockDrafts.clear()
    mockUnsent.length = 0
    forgetOutbox()
  })

  it('keeps the transfer draft while the receipt is only on the phone, and drops it once the server has it', () => {
    mockDrafts.set(PEER, { request: {} as SendDraft['request'], signature: SIGNATURE })
    forgetDraftOfDelivered(text(paidLink(SIGNATURE), 'sending'))
    expect(mockDrafts.has(PEER)).toBe(true)
    forgetDraftOfDelivered(text(paidLink('4'.repeat(88))))
    expect(mockDrafts.has(PEER)).toBe(true)
    forgetDraftOfDelivered(text(paidLink(SIGNATURE)))
    expect(mockDrafts.has(PEER)).toBe(false)
  })

  it('never drops a draft without a signature (the transfer is still in the wallet)', () => {
    mockDrafts.set(PEER, { request: {} as SendDraft['request'] })
    forgetDraftOfDelivered(text(paidLink(SIGNATURE)))
    expect(mockDrafts.has(PEER)).toBe(true)
  })

  it('takes in the unsent texts of every chat after a start, without name messages', async () => {
    mockUnsent.push(text(paidLink(SIGNATURE), 'failed'), text(nameLink('Ann'), 'failed'))
    await recoverUnsentTexts()
    expect(outboxOf($outbox.get(), PEER).map((item) => item.text)).toEqual([paidLink(SIGNATURE)])
  })
})
