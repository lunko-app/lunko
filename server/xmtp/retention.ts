// Mia keeps no message for more than a day: her messaging database holds what she was sent and
// what she said for 24 hours at most. Every hour, and once at start, she deletes from her own
// database each message it has held for more than 23 hours, with the reactions to it. Reactions
// and read receipts she never reads leave as they arrive (UNUSED_KINDS), and her client runs
// without device sync, so her database takes in no preference messages of its own. Deleting
// locally publishes nothing: the people she talks with keep their own copies. Her requests and her
// refund ledger keep their own terms (refund.ts).

import { Timestamp } from '@xmtp/node-sdk'

/** The longest a message stays in Mia's database. */
export const MESSAGE_RETENTION_MS = 24 * 60 * 60 * 1000
/** How often she sweeps; a sweep takes what is older than the retention less one interval. */
export const SWEEP_EVERY_MS = 60 * 60 * 1000
/** Messages and conversations asked for at a time. */
const PAGE = 500
/** A conversation whose old messages keep coming back is left for the next sweep after this. */
const MAX_ROUNDS = 1_000

type Consent = 'allowed' | 'unknown' | 'denied'

/**
 * Kinds of message Mia never reads: they leave her database as they arrive. The message list
 * never shows them on their own (a reaction is folded into the message it answers, a read
 * receipt not at all), so the sweep could not find them later.
 */
export const UNUSED_KINDS: ReadonlySet<string> = new Set(['reaction', 'readReceipt'])

/** A listed message, with the reactions folded into it. */
export interface SweptMessage {
  readonly id: string
  readonly reactions: readonly { readonly id: string }[]
}

/** What the sweep needs of a conversation: its place in the list and its old messages. */
export interface SweptConversation {
  readonly id: string
  readonly createdAt: Timestamp
  messages(options: { insertedBefore: Timestamp; limit: number }): Promise<readonly SweptMessage[]>
}

/** What the sweep needs of the messaging client. */
export interface MessageStore {
  readonly conversations: {
    list(options: {
      consentStates: Consent[]
      includeDuplicateDms: boolean
      limit: number
      orderBy: 'createdAt'
      createdBefore?: Timestamp
      beforeId?: string
    }): Promise<readonly SweptConversation[]>
    /** From this installation's database only; nothing is published. */
    deleteMessageLocally(id: string): Promise<void>
  }
}

export interface SweepResult {
  conversations: number
  /** Deletions the database accepted: messages and the reactions folded into them. */
  deleted: number
  /** Old messages still listed after the sweep (up to a page a conversation): left for the next one. */
  kept: number
}

/** The cutoff of a sweep at `nowMs`: what was stored before it is past the retention by then. */
export function sweepCutoff(nowMs: number): number {
  return nowMs - (MESSAGE_RETENTION_MS - SWEEP_EVERY_MS)
}

const toTimestamp = (ms: number) => new Timestamp(BigInt(Math.floor(ms)) * 1_000_000n)

/**
 * Deletes, from this installation's database only, every message stored there before
 * `cutoffMs`, in every conversation (all consent states, duplicate DMs included), and every
 * reaction to it, however recent: once the message is gone, nothing would list its reactions.
 */
export async function sweepMessages(store: MessageStore, cutoffMs: number): Promise<SweepResult> {
  const insertedBefore = toTimestamp(cutoffMs)
  const result: SweepResult = { conversations: 0, deleted: 0, kept: 0 }
  const seen = new Set<string>()
  let cursor: { createdBefore: Timestamp; beforeId: string } | undefined
  for (;;) {
    const page = await store.conversations.list({
      consentStates: ['allowed', 'unknown', 'denied'],
      includeDuplicateDms: true,
      limit: PAGE,
      orderBy: 'createdAt',
      ...cursor,
    })
    const fresh = page.filter((conversation) => !seen.has(conversation.id))
    for (const conversation of fresh) {
      seen.add(conversation.id)
      result.conversations += 1
      await sweepConversation(store, conversation, insertedBefore, result)
    }
    const last = page.at(-1)
    if (page.length < PAGE || fresh.length === 0 || !last) break
    cursor = { beforeId: last.id, createdBefore: last.createdAt }
  }
  return result
}

async function sweepConversation(
  store: MessageStore,
  conversation: SweptConversation,
  insertedBefore: Timestamp,
  result: SweepResult,
): Promise<void> {
  const tried = new Set<string>()
  for (let round = 0; round < MAX_ROUNDS; round += 1) {
    const old = await conversation.messages({ insertedBefore, limit: PAGE })
    const fresh = old.filter((message) => !tried.has(message.id))
    for (const message of fresh) {
      tried.add(message.id)
      try {
        // Reactions first: a message that stays keeps them listed for the next sweep.
        for (const reaction of message.reactions) {
          await store.conversations.deleteMessageLocally(reaction.id)
          result.deleted += 1
        }
        await store.conversations.deleteMessageLocally(message.id)
        result.deleted += 1
      } catch {
        // Whatever stays is counted below and tried again by the next sweep.
      }
    }
    // The last page, or only messages already tried in this sweep came back.
    if (old.length < PAGE || fresh.length === 0) break
  }
  if (tried.size > 0) result.kept += (await conversation.messages({ insertedBefore, limit: PAGE })).length
}
