// A report about a person (MESSAGING «Спам і скарги без читання вмісту», SOCIAL «Блок, скарга,
// видалення облікового запису»). The phone of the person who reports builds it from the messages
// they marked, and the screen shows the very text that goes: nothing else from the chat leaves the
// phone. Lunko Edge checks the same format (server/edge/src/reports.ts) and refuses any other.

export const REPORT_REASONS = ['spam', 'scam', 'abuse', 'other'] as const
export type ReportReason = (typeof REPORT_REASONS)[number]

/** A report carries at most this many messages, each at most this long (as Edge accepts). */
export const REPORT_MAX_MESSAGES = 20
export const REPORT_MAX_TEXT = 4000

export interface ReportedMessage {
  id: string
  sentAt: Date
  fromMe: boolean
  text: string
}

export interface ReportInput {
  /** The reported person's messaging inbox. */
  inboxId: string
  conversationId: string
  reason: ReportReason
  /** The messages the person marked, in any order. */
  messages: ReportedMessage[]
}

const OPAQUE_ID = /^[0-9a-f]{16,128}$/
const ELLIPSIS = '…'

/**
 * A message text as it goes in a report: at most `REPORT_MAX_TEXT` UTF-16 units (as Edge counts), a
 * cut one ends with "…" and never splits an emoji.
 */
export function reportText(text: string): string {
  if (text.length <= REPORT_MAX_TEXT) return text
  let kept = ''
  for (const character of text) {
    if (kept.length + character.length > REPORT_MAX_TEXT - ELLIPSIS.length) break
    kept += character
  }
  return kept + ELLIPSIS
}

/**
 * The report text, exactly as it goes to Lunko Edge and as the device key signs its digest. The
 * marked messages go oldest first, each with who wrote it ("reported" or "reporter"); messages with
 * an id Edge would refuse, or past the first `REPORT_MAX_MESSAGES`, are left out.
 */
export function buildReport(input: ReportInput): string {
  const unique = new Map(input.messages.map((message) => [message.id, message]))
  const messages = [...unique.values()]
    .filter((message) => OPAQUE_ID.test(message.id) && message.text.length > 0)
    .sort((a, b) => a.sentAt.getTime() - b.sentAt.getTime())
    .slice(-REPORT_MAX_MESSAGES)
    .map((message) => ({
      author: message.fromMe ? 'reporter' : 'reported',
      id: message.id,
      sentAt: message.sentAt.toISOString(),
      text: reportText(message.text),
    }))
  return JSON.stringify({
    conversationId: input.conversationId,
    inboxId: input.inboxId,
    messages,
    reason: input.reason,
    v: 1,
  })
}

/** The messages a report would carry, for the screen that shows what goes. */
export function reportPreview(input: ReportInput): { fromMe: boolean; text: string }[] {
  const report = JSON.parse(buildReport(input)) as { messages: { author: string; text: string }[] }
  return report.messages.map((message) => ({ fromMe: message.author === 'reporter', text: message.text }))
}
