// A report about a person (MESSAGING «Спам і скарги без читання вмісту», SOCIAL «Блок, скарга,
// видалення облікового запису»). The phone of the person who reports builds it from the messages
// they marked, and the screen shows the very text that goes: nothing else from the chat leaves the
// phone. Lunko Edge checks the same format (server/edge/src/reports.ts) and refuses any other.

export const REPORT_REASONS = ['spam', 'scam', 'abuse', 'other'] as const
export type ReportReason = (typeof REPORT_REASONS)[number]

/** A report carries at most this many messages, each at most this long (as Edge accepts). */
export const REPORT_MAX_MESSAGES = 20
export const REPORT_MAX_TEXT = 4000
/**
 * The whole report text, at most this many bytes in UTF-8: one budget with Lunko Edge
 * (server/edge/src/reports.ts). `buildReport` fits the marked messages into it.
 */
export const REPORT_MAX_BYTES = 32 * 1024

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
const REPLACEMENT = '�'

/**
 * A text Lunko Edge can keep: U+0000 and half of a surrogate pair become U+FFFD. Edge refuses both
 * (its database cannot hold them), and a message from another app may carry them.
 */
export function keepable(text: string): string {
  let kept = ''
  for (let index = 0; index < text.length; index += 1) {
    const unit = text.charCodeAt(index)
    const high = unit >= 0xd800 && unit <= 0xdbff
    const next = high ? text.charCodeAt(index + 1) : 0
    if (high && next >= 0xdc00 && next <= 0xdfff) {
      kept += text.slice(index, index + 2)
      index += 1
    } else if (unit === 0 || (unit >= 0xd800 && unit <= 0xdfff)) {
      kept += REPLACEMENT
    } else {
      kept += text[index]
    }
  }
  return kept
}

/**
 * A message text as it goes in a report: at most `REPORT_MAX_TEXT` UTF-16 units (as Edge counts), a
 * cut one ends with "…" and never splits an emoji; U+0000 and half of a surrogate pair read U+FFFD.
 */
export function reportText(text: string): string {
  if (text.length <= REPORT_MAX_TEXT) return keepable(text)
  let kept = ''
  for (const character of text) {
    if (kept.length + character.length > REPORT_MAX_TEXT - ELLIPSIS.length) break
    kept += character
  }
  return keepable(kept) + ELLIPSIS
}

const utf8 = new TextEncoder()

/** The bytes a character takes in the report text: UTF-8, with JSON's escapes. */
function jsonBytes(character: string): number {
  const code = character.codePointAt(0) ?? 0
  if (code === 0x22 || code === 0x5c) return 2
  if (code < 0x20) return [0x08, 0x09, 0x0a, 0x0c, 0x0d].includes(code) ? 2 : 6
  if (code < 0x80) return 1
  if (code < 0x800) return 2
  return code < 0x10000 ? 3 : 4
}

function textBytes(text: string): number {
  let bytes = 0
  for (const character of text) bytes += jsonBytes(character)
  return bytes
}

/** `text` in at most `bytes` bytes of the report: whole, or cut with "…" and never inside an emoji. */
function cutToBytes(text: string, bytes: number): string {
  if (textBytes(text) <= bytes) return text
  let kept = ''
  let used = jsonBytes(ELLIPSIS)
  for (const character of text) {
    used += jsonBytes(character)
    if (used > bytes) break
    kept += character
  }
  return kept + ELLIPSIS
}

/** The largest size every text may keep so that all of them together take at most `room` bytes. */
function commonCap(sizes: number[], room: number): number {
  let low = 0
  let high = Math.max(0, ...sizes)
  while (low < high) {
    const middle = Math.ceil((low + high) / 2)
    if (sizes.reduce((sum, size) => sum + Math.min(size, middle), 0) <= room) low = middle
    else high = middle - 1
  }
  return low
}

/**
 * The report text, exactly as it goes to Lunko Edge and as the device key signs its digest. The
 * marked messages go oldest first, each with who wrote it ("reported" or "reporter"); messages with
 * an id Edge would refuse, or past the first `REPORT_MAX_MESSAGES`, are left out. The whole text fits
 * `REPORT_MAX_BYTES`: short messages stay whole, and long ones are cut to one common length.
 */
export function buildReport(input: ReportInput): string {
  const unique = new Map(input.messages.map((message) => [message.id, message]))
  const marked = [...unique.values()]
    .filter((message) => OPAQUE_ID.test(message.id) && message.text.length > 0)
    .sort((a, b) => a.sentAt.getTime() - b.sentAt.getTime())
    .slice(-REPORT_MAX_MESSAGES)
    .map((message) => ({
      author: message.fromMe ? 'reporter' : 'reported',
      id: message.id,
      sentAt: message.sentAt.toISOString(),
      text: reportText(message.text),
    }))
  const write = (messages: typeof marked) =>
    JSON.stringify({
      conversationId: input.conversationId,
      inboxId: input.inboxId,
      messages,
      reason: input.reason,
      v: 1,
    })
  const bytes = (text: string) => utf8.encode(text).length
  const room = REPORT_MAX_BYTES - bytes(write(marked.map((message) => ({ ...message, text: '' }))))
  const cap = commonCap(
    marked.map((message) => textBytes(message.text)),
    room,
  )
  let messages = marked.map((message) => ({ ...message, text: cutToBytes(message.text, cap) }))
  // Never past the budget, whatever the count above: the oldest marked messages would go first.
  while (messages.length > 0 && bytes(write(messages)) > REPORT_MAX_BYTES) messages = messages.slice(1)
  return write(messages)
}

/** The messages a report would carry, for the screen that shows what goes. */
export function reportPreview(input: ReportInput): { fromMe: boolean; text: string }[] {
  const report = JSON.parse(buildReport(input)) as { messages: { author: string; text: string }[] }
  return report.messages.map((message) => ({ fromMe: message.author === 'reporter', text: message.text }))
}
