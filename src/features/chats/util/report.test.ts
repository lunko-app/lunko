import { describe, expect, it } from '@jest/globals'

import {
  buildReport,
  REPORT_MAX_MESSAGES,
  REPORT_MAX_TEXT,
  type ReportedMessage,
  reportPreview,
  reportText,
} from '@/features/chats/util/report'

const INBOX = 'ab'.repeat(32)
const CONVERSATION = 'cd'.repeat(16)

function message(index: number, fromMe = false, text = `text ${index}`): ReportedMessage {
  return { fromMe, id: index.toString(16).padStart(32, '0'), sentAt: new Date(1_765_000_000_000 + index * 1000), text }
}

describe('a report', () => {
  it('carries the marked messages only, oldest first, with who wrote each', () => {
    const report = JSON.parse(
      buildReport({
        conversationId: CONVERSATION,
        inboxId: INBOX,
        messages: [message(3), message(1, true), message(2)],
        reason: 'scam',
      }),
    )
    expect(report).toEqual({
      conversationId: CONVERSATION,
      inboxId: INBOX,
      messages: [
        { author: 'reporter', id: message(1).id, sentAt: message(1).sentAt.toISOString(), text: 'text 1' },
        { author: 'reported', id: message(2).id, sentAt: message(2).sentAt.toISOString(), text: 'text 2' },
        { author: 'reported', id: message(3).id, sentAt: message(3).sentAt.toISOString(), text: 'text 3' },
      ],
      reason: 'scam',
      v: 1,
    })
  })

  it('keeps the newest twenty messages, each once', () => {
    const messages = Array.from({ length: 30 }, (_, index) => message(index + 1))
    const report = JSON.parse(
      buildReport({ conversationId: CONVERSATION, inboxId: INBOX, messages: [...messages, messages[29]], reason: 'spam' }),
    )
    expect(report.messages).toHaveLength(REPORT_MAX_MESSAGES)
    expect(report.messages[0].text).toBe('text 11')
    expect(report.messages.at(-1).text).toBe('text 30')
  })

  it('cuts a long text to what Lunko Edge takes, never in the middle of an emoji', () => {
    const long = 'a'.repeat(REPORT_MAX_TEXT - 2) + '🙂🙂🙂'
    const cut = reportText(long)
    expect(cut.length).toBeLessThanOrEqual(REPORT_MAX_TEXT)
    expect(cut.endsWith('…')).toBe(true)
    expect(cut).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/)
    expect(reportText('short')).toBe('short')
  })

  it('shows on the screen exactly the texts that go', () => {
    const input = {
      conversationId: CONVERSATION,
      inboxId: INBOX,
      messages: [message(2, true, 'mine'), message(1, false, 'theirs')],
      reason: 'abuse' as const,
    }
    expect(reportPreview(input)).toEqual([
      { fromMe: false, text: 'theirs' },
      { fromMe: true, text: 'mine' },
    ])
  })
})
