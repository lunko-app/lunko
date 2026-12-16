// What a chat shows of one message from the messaging library. LUNKO sends only text, but people write
// from other apps too: a reply there is a text with a quote, and a photo, a file or a payment action is a
// kind LUNKO cannot show yet. Such a message is not dropped: the chat shows one quiet line for it, so the
// person knows something came. Receipts, reactions, group changes and deleted messages show nothing.

/** The chat's view of a message: its text, a line for a kind LUNKO cannot show, or nothing at all. */
export type ReadableContent = { text: string } | { unsupported: true } | undefined

/** Kinds a person sends that LUNKO cannot show yet. Anything not named here, and not text, shows nothing. */
const UNSUPPORTED = new Set([
  'actions',
  'attachment',
  'custom',
  'intent',
  'multiRemoteAttachment',
  'remoteAttachment',
  'transactionReference',
  'unknown',
  'walletSendCalls',
])

function textOf(content: { readonly kind: string }): string | null {
  if (content.kind !== 'text' && content.kind !== 'markdown') return null
  const { value } = content as { value?: unknown }
  return typeof value === 'string' ? value : null
}

/** Reads a message's content (the library's `message.content`). */
export function readableContent(content: { readonly kind: string }): ReadableContent {
  const text = textOf(content)
  if (text !== null) return { text }
  if (content.kind === 'reply') {
    // A reply shows its own words; the quoted message is in the chat above.
    const { body } = content as { body?: { kind?: unknown } }
    const reply = body && typeof body.kind === 'string' ? textOf(body as { kind: string }) : null
    return reply !== null ? { text: reply } : { unsupported: true }
  }
  return UNSUPPORTED.has(content.kind) ? { unsupported: true } : undefined
}
