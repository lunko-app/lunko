import { beforeEach, describe, expect, it, jest } from '@jest/globals'

import type { MessagingSession, MessagingText } from '@/adapters/messaging/xmtp'
import type { SendDraft } from '@/features/pay/data-access/pending-payments'

import { paidLink } from '../util/chat-links'
import { nameLink } from '../util/display-name'
import { $outbox, forgetOutbox, outboxOf, retryFromOutbox, sendFromOutbox } from './outbox'
import { forgetDraftOfDelivered, recoverUnsentTexts, sendReceiptOnce } from './unsent-texts'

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

/** A chat whose texts cannot be kept until it opens, and what it sent, in order. */
function chat() {
  const published: string[] = []
  const kept = new Map<string, string>()
  const state = { keeps: 0, open: false, refuse: new Set<string>() }
  const library = {
    inboxId: 'me',
    async prepareText(_peer: string, body: string) {
      if (!state.open || state.refuse.has(body)) throw new Error('no chat yet')
      state.keeps += 1
      kept.set(`m${state.keeps}`, body)
      return `m${state.keeps}`
    },
    async publishText(peer: string, id: string): Promise<MessagingText> {
      const body = kept.get(id) ?? ''
      published.push(body)
      return { ...text(body), id, peerInboxId: peer }
    },
  }
  const session = () => Promise.resolve(library as unknown as MessagingSession)
  return { published, send: (body: string) => sendFromOutbox(PEER, body, session), state }
}

const queued = () => outboxOf($outbox.get(), PEER).map((item) => `${item.text}:${item.delivery}`)

async function settle() {
  for (let i = 0; i < 20; i += 1) await Promise.resolve()
}

describe('one receipt for one payment', () => {
  beforeEach(() => forgetOutbox())

  it('queues the receipt once behind a text that did not go out, however often it is confirmed', async () => {
    const { published, send, state } = chat()
    await expect(send('hi')).rejects.toThrow('no chat yet')
    const receipt = paidLink(SIGNATURE)
    // "Check again" confirms the payment twice: the sheet is done each time, and no second copy waits.
    await expect(sendReceiptOnce(PEER, SIGNATURE, receipt, [], send)).resolves.toBeUndefined()
    await expect(sendReceiptOnce(PEER, SIGNATURE, receipt, [], send)).resolves.toBeUndefined()
    expect(queued()).toEqual(['hi:failed', `${receipt}:failed`])
    state.open = true
    retryFromOutbox(PEER, outboxOf($outbox.get(), PEER)[0].id)
    await settle()
    expect(published).toEqual(['hi', receipt])
  })

  it('queues it once when its own keep fails', async () => {
    const { published, send, state } = chat()
    state.open = true
    const receipt = paidLink(SIGNATURE)
    state.refuse.add(receipt)
    await sendReceiptOnce(PEER, SIGNATURE, receipt, [], send)
    await sendReceiptOnce(PEER, SIGNATURE, receipt, [], send)
    expect(queued()).toEqual([`${receipt}:failed`])
    state.refuse.clear()
    retryFromOutbox(PEER, outboxOf($outbox.get(), PEER)[0].id)
    await settle()
    expect(published).toEqual([receipt])
  })

  it('sends nothing when the chat already has the receipt, and fails only when nothing is left in the chat', async () => {
    const { published, send } = chat()
    const receipt = paidLink(SIGNATURE)
    await sendReceiptOnce(PEER, SIGNATURE, receipt, [text(receipt)], send)
    expect(queued()).toEqual([])
    expect(published).toEqual([])
    const lost = () => Promise.reject(new Error('no network'))
    await expect(sendReceiptOnce(PEER, SIGNATURE, receipt, [], lost)).rejects.toThrow('no network')
  })
})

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
