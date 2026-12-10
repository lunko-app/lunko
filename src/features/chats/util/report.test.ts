import { describe, expect, it } from '@jest/globals'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import {
  buildReport,
  REPORT_MAX_BYTES,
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
      buildReport({
        conversationId: CONVERSATION,
        inboxId: INBOX,
        messages: [...messages, messages[29]],
        reason: 'spam',
      }),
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

  it('replaces U+0000 and half of a surrogate pair, which Lunko Edge refuses, before the screen shows them', () => {
    expect(reportText('seed\u0000phrase')).toBe('seed�phrase')
    expect(reportText('ends with half \uD83D')).toBe('ends with half �')
    expect(reportText('\uDE42 starts with the other half')).toBe('� starts with the other half')
    expect(reportText('a whole pair 🙂 stays')).toBe('a whole pair 🙂 stays')
    const long = reportText('\u0000'.repeat(REPORT_MAX_TEXT + 10))
    expect(long.length).toBeLessThanOrEqual(REPORT_MAX_TEXT)
    expect(long).not.toContain('\u0000')

    const input = {
      conversationId: CONVERSATION,
      inboxId: INBOX,
      messages: [message(1, false, 'pay \u0000 me \uD83D')],
      reason: 'scam' as const,
    }
    expect(reportPreview(input)).toEqual([{ fromMe: false, text: 'pay � me �' }])
    const sent = JSON.parse(buildReport(input)).messages[0].text as string
    expect(sent).toBe('pay � me �')
  })

  it('fits twenty of the longest messages into the byte budget Lunko Edge takes, each cut alike', () => {
    const bytes = (text: string) => new TextEncoder().encode(text).length
    const kinds = {
      control: '\u0001'.repeat(REPORT_MAX_TEXT),
      cyrillic: 'я'.repeat(REPORT_MAX_TEXT),
      emoji: '🙂'.repeat(REPORT_MAX_TEXT / 2),
      han: '字'.repeat(REPORT_MAX_TEXT),
      quotes: '"\\'.repeat(REPORT_MAX_TEXT / 2),
    }
    for (const [kind, text] of Object.entries(kinds)) {
      const input = {
        conversationId: 'cd'.repeat(64),
        inboxId: INBOX,
        messages: Array.from({ length: REPORT_MAX_MESSAGES }, (_, index) => message(index + 1, index % 2 === 0, text)),
        reason: 'other' as const,
      }
      const report = buildReport(input)
      expect({ bytes: bytes(report) <= REPORT_MAX_BYTES, kind }).toEqual({ bytes: true, kind })
      const sent = JSON.parse(report).messages as { text: string }[]
      expect(sent).toHaveLength(REPORT_MAX_MESSAGES)
      expect(sent.every((item) => item.text.endsWith('…') && item.text.length <= REPORT_MAX_TEXT)).toBe(true)
      expect(new Set(sent.map((item) => item.text)).size).toBe(1)
      expect(sent[0].text).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/)
      // The budget is used, not wasted: another message's worth would not fit.
      expect(bytes(report)).toBeGreaterThan(REPORT_MAX_BYTES - 2 * REPORT_MAX_MESSAGES * 6)
      expect(reportPreview(input).map((line) => line.text)).toEqual(sent.map((item) => item.text))
    }
  })

  it('keeps short messages whole and gives the rest of the budget to the long one', () => {
    const long = 'я'.repeat(REPORT_MAX_TEXT)
    const messages = [message(1, false, long), ...Array.from({ length: 19 }, (_, index) => message(index + 2))]
    const report = JSON.parse(buildReport({ conversationId: CONVERSATION, inboxId: INBOX, messages, reason: 'spam' }))
    expect(report.messages[0].text).toBe(long)
    expect(report.messages.slice(1).map((item: { text: string }) => item.text)).toEqual(
      Array.from({ length: 19 }, (_, index) => `text ${index + 2}`),
    )
  })

  it('keeps one budget with Lunko Edge', () => {
    const edge = readFileSync(join(__dirname, '../../../../server/edge/src/reports.ts'), 'utf8')
    const valueOf = (name: string) => {
      const expression = new RegExp(`^export const ${name} = ([0-9_ *]+)$`, 'm').exec(edge)?.[1]
      if (!expression) throw new Error(`${name} is not in server/edge/src/reports.ts`)
      return expression.split('*').reduce((product, factor) => product * Number(factor.trim().replace(/_/g, '')), 1)
    }
    expect(valueOf('REPORT_MAX_BYTES')).toBe(REPORT_MAX_BYTES)
    expect(valueOf('REPORT_MAX_TEXT')).toBe(REPORT_MAX_TEXT)
    expect(valueOf('REPORT_MAX_MESSAGES')).toBe(REPORT_MAX_MESSAGES)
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
