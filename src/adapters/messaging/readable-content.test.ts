import { describe, expect, it } from '@jest/globals'

import { readableContent } from './readable-content'

describe('readableContent', () => {
  it('shows a text, and the words of a markdown message', () => {
    expect(readableContent({ kind: 'text', value: 'hi' } as never)).toEqual({ text: 'hi' })
    expect(readableContent({ kind: 'markdown', value: '**hi**' } as never)).toEqual({ text: '**hi**' })
  })

  it('shows the words of a reply written in another app', () => {
    const reply = { body: { kind: 'text', value: 'sure, tomorrow' }, kind: 'reply', referenceId: 'm1' }
    expect(readableContent(reply as never)).toEqual({ text: 'sure, tomorrow' })
    const markdownReply = { body: { kind: 'markdown', value: '_ok_' }, kind: 'reply', referenceId: 'm1' }
    expect(readableContent(markdownReply as never)).toEqual({ text: '_ok_' })
  })

  it('keeps a photo, a file, a payment action or an unknown kind as a line, not dropped', () => {
    for (const kind of [
      'attachment',
      'remoteAttachment',
      'multiRemoteAttachment',
      'transactionReference',
      'walletSendCalls',
      'actions',
      'intent',
      'custom',
      'unknown',
    ]) {
      expect(readableContent({ kind } as never)).toEqual({ unsupported: true })
    }
    const photoReply = { body: { kind: 'remoteAttachment' }, kind: 'reply', referenceId: 'm1' }
    expect(readableContent(photoReply as never)).toEqual({ unsupported: true })
  })

  it('shows nothing for receipts, reactions, group changes, leave requests and deleted messages', () => {
    for (const kind of ['readReceipt', 'reaction', 'groupUpdated', 'leaveRequest', 'deletedMessage']) {
      expect(readableContent({ kind } as never)).toBeUndefined()
    }
  })

  it('never shows a text whose value is not text', () => {
    expect(readableContent({ kind: 'text', value: 42 } as never)).toBeUndefined()
  })
})
