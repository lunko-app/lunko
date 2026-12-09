// Mia's message retention. At start and every 30 minutes, a pass deletes from her own messaging
// database each message it has held for more than 22 hours, with the reactions to it. A pass that
// runs past 10 minutes is given up, so that the next one starts on time; the next one starts after
// the last conversation that pass entered and takes that one last, so a conversation that always
// fails or hangs holds up none of the others. Passes that finish take a message within 22 h 40 min
// of its arrival, and within 23 h 10 min when one pass in between fails (WORST_CASE_AGE_MS); three
// passes in a row that do not finish log one "Retention is late" line. Reactions and read receipts
// she never reads leave as they arrive (UNUSED_KINDS); one that will not go is tried again by the
// next pass. Her client runs without device sync, so her database takes in no preference messages
// of its own. Deleting locally publishes nothing: the people she talks with keep their own copies.
// What the passes leave is listed in README.md. Her requests and her refund ledger keep their own
// terms (refund.ts). keepRetention wires all of it, so that mia.ts holds one call
// (test/mia-wiring.test.ts checks it).

import { Timestamp } from '@xmtp/node-sdk'

const MINUTE = 60 * 1000
const HOUR = 60 * MINUTE

/** The term the passes are built to stay within: WORST_CASE_AGE_MS leaves half an hour of it. */
export const MESSAGE_RETENTION_MS = 24 * HOUR
/** A pass takes every message stored longer ago than this. */
export const SWEEP_AGE_MS = 22 * HOUR
/** How often she sweeps. */
export const SWEEP_EVERY_MS = 30 * MINUTE
/** A pass that runs longer is given up, so that the next one starts on time. */
export const SWEEP_TIMEOUT_MS = 10 * MINUTE
/**
 * The longest a message can stay: stored just after a pass, it waits one interval; if that pass
 * fails or is given up, one more; the pass that takes it ends within its time limit.
 */
export const WORST_CASE_AGE_MS = SWEEP_AGE_MS + 2 * SWEEP_EVERY_MS + SWEEP_TIMEOUT_MS
/** Messages and conversations asked for at a time. */
const PAGE = 500
/** A conversation whose old messages keep coming back is left for the next pass after this. */
const MAX_ROUNDS = 1_000
/** Unused messages whose delete failed, kept by id for the next pass; the oldest goes first past this. */
const RETRY_LIMIT = 10_000
/** Passes in a row that do not finish before the log says retention is late: the bound above allows one. */
export const LATE_AFTER = 3

type Consent = 'allowed' | 'unknown' | 'denied'

/**
 * Kinds of message Mia never reads: they leave her database as they arrive. The message list
 * never shows them on their own (a reaction is folded into the message it answers, a read
 * receipt not at all), so the sweep could not find them later.
 */
export const UNUSED_KINDS: ReadonlySet<string> = new Set(['reaction', 'readReceipt'])

/** Her client's options that retention depends on: one installation and nothing to share with
 * another, so no sync group and no preference messages that no pass could list. */
export const RETENTION_CLIENT_OPTIONS = { deviceSync: false } as const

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
  /** Old messages still listed after the pass (up to a page a conversation): left for the next one. */
  kept: number
  /** The pass reached its deadline and stopped; what is left waits for the next one. */
  timedOut: boolean
}

/** A place in the conversation list: a listing from it starts after this conversation. */
export interface SweepCursor {
  readonly createdBefore: Timestamp
  readonly beforeId: string
}

export interface SweepOptions {
  /** Start after this conversation, go to the end of the list, then round from the top. */
  readonly from?: SweepCursor
  /**
   * Called as each conversation is entered, before its messages are looked at. If the pass stops,
   * the next one starts after the last conversation entered: past one it could not get through.
   */
  readonly onEnter?: (cursor: SweepCursor) => void
}

/** The cutoff of a pass that starts at `nowMs`: what was stored before it is taken. */
export function sweepCutoff(nowMs: number): number {
  return nowMs - SWEEP_AGE_MS
}

const toTimestamp = (ms: number) => new Timestamp(BigInt(Math.floor(ms)) * 1_000_000n)

/**
 * Deletes, from this installation's database only, every message stored there before
 * `cutoffMs`, in every conversation (all consent states, duplicate DMs included), and every
 * reaction to it, however recent: once the message is gone, nothing would list its reactions.
 * Between deletions it looks at the clock and stops once `deadlineMs` has come. Started `from` a
 * place in the list, it goes to the end and then round from the top, so each conversation is
 * reached once.
 */
export async function sweepMessages(
  store: MessageStore,
  cutoffMs: number,
  deadlineMs = Number.POSITIVE_INFINITY,
  { from, onEnter }: SweepOptions = {},
): Promise<SweepResult> {
  const insertedBefore = toTimestamp(cutoffMs)
  const result: SweepResult = { conversations: 0, deleted: 0, kept: 0, timedOut: false }
  const late = () => {
    if (Date.now() < deadlineMs) return false
    result.timedOut = true
    return true
  }
  const seen = new Set<string>()
  let cursor: SweepCursor | undefined = from
  let roundFromTop = from === undefined
  while (!late()) {
    const page = await store.conversations.list({
      consentStates: ['allowed', 'unknown', 'denied'],
      includeDuplicateDms: true,
      limit: PAGE,
      orderBy: 'createdAt',
      ...cursor,
    })
    const fresh = page.filter((conversation) => !seen.has(conversation.id))
    for (const conversation of fresh) {
      if (late()) return result
      seen.add(conversation.id)
      result.conversations += 1
      onEnter?.({ beforeId: conversation.id, createdBefore: conversation.createdAt })
      await sweepConversation(conversation, insertedBefore, store, result, late)
      if (result.timedOut) return result
    }
    const last = page.at(-1)
    if (page.length < PAGE || fresh.length === 0 || !last) {
      // The end of the list, or back where this pass began: a pass that began in the middle goes
      // round once from the top.
      if (roundFromTop) break
      roundFromTop = true
      cursor = undefined
      continue
    }
    cursor = { beforeId: last.id, createdBefore: last.createdAt }
  }
  return result
}

async function sweepConversation(
  conversation: SweptConversation,
  insertedBefore: Timestamp,
  store: MessageStore,
  result: SweepResult,
  late: () => boolean,
): Promise<void> {
  const tried = new Set<string>()
  for (let round = 0; round < MAX_ROUNDS; round += 1) {
    if (late()) return
    const old = await conversation.messages({ insertedBefore, limit: PAGE })
    const fresh = old.filter((message) => !tried.has(message.id))
    for (const message of fresh) {
      if (late()) return
      tried.add(message.id)
      try {
        // Reactions first: a message that stays keeps them listed for the next pass.
        for (const reaction of message.reactions) {
          await store.conversations.deleteMessageLocally(reaction.id)
          result.deleted += 1
        }
        await store.conversations.deleteMessageLocally(message.id)
        result.deleted += 1
      } catch {
        // Whatever stays is counted below and tried again by the next pass.
      }
    }
    // The last page, or only messages already tried in this pass came back.
    if (old.length < PAGE || fresh.length === 0) break
  }
  if (tried.size > 0 && !late()) result.kept += (await conversation.messages({ insertedBefore, limit: PAGE })).length
}

/** A message as the stream hands it over: what dropIfUnused needs of it. */
export interface ArrivingMessage {
  readonly id: string
  readonly content: { readonly kind: string }
}

export interface RetentionOptions {
  /** Mia's messaging client. */
  readonly store: MessageStore
  /** One line a pass, with counts only: never an id, a name or a word of a message. */
  readonly log: (line: string) => void
  /** Runs on every tick before the pass: the request and refund files trim themselves by the clock. */
  readonly onTick?: () => void
}

export interface Retention {
  /** Deletes a reaction or a read receipt as it arrives; true when the message was of such a kind. */
  dropIfUnused(message: ArrivingMessage): Promise<boolean>
  /** One pass now, unless one is under way (then that one); settles when it ends or is given up. */
  sweep(): Promise<void>
  /** No more ticks; a pass under way runs out. */
  stop(): void
}

/** A failure named without its message, which could quote what it failed on. */
export function failureName(error: unknown): string {
  if (!(error instanceof Error)) return 'error'
  const code = (error as { code?: unknown }).code
  return typeof code === 'string' ? code : error.name
}

/**
 * Mia's retention, wired: one pass at once, one every SWEEP_EVERY_MS on the clock (she runs for
 * weeks between restarts), each given up after SWEEP_TIMEOUT_MS, and the drop of unused messages
 * as they arrive, with a retry of any that would not go. A pass that does not finish leaves the
 * next one its place in the list; LATE_AFTER of them in a row are logged once.
 */
export function keepRetention({ store, log, onTick }: RetentionOptions): Retention {
  const retry = new Set<string>()
  let running: Promise<void> | null = null
  /** Where the next pass starts: after the last conversation a pass that did not finish entered. */
  let resumeFrom: SweepCursor | undefined
  let unfinished = 0

  /** Counts passes that did not finish, and says so once when retention falls behind and once when it is back. */
  function note(finished: boolean) {
    if (finished) {
      if (unfinished >= LATE_AFTER) log('Retention is on time again')
      unfinished = 0
      return
    }
    unfinished += 1
    if (unfinished === LATE_AFTER) {
      log(`Retention is late: ${LATE_AFTER} passes in a row did not finish, so messages may stay past a day`)
    }
  }

  async function work(startedAt: number, from: SweepCursor | undefined, onEnter: (cursor: SweepCursor) => void) {
    const deadline = startedAt + SWEEP_TIMEOUT_MS
    let retried = 0
    for (const id of [...retry]) {
      if (Date.now() >= deadline) break
      try {
        await store.conversations.deleteMessageLocally(id)
        retry.delete(id)
        retried += 1
      } catch {
        // Stays for the next pass.
      }
    }
    return { retried, swept: await sweepMessages(store, sweepCutoff(startedAt), deadline, { from, onEnter }) }
  }

  function sweep(): Promise<void> {
    if (running) return running
    const startedAt = Date.now()
    const from = resumeFrom
    let entered: SweepCursor | undefined
    // A pass that does not finish hands the next one the last conversation it entered: the next
    // starts after it and comes back to it last, so one that always fails or hangs holds up none of
    // the others. A pass that entered none sends the next one to the top.
    const stopped = () => {
      resumeFrom = entered
      return false
    }
    let timer: ReturnType<typeof setTimeout> | undefined
    const givenUp = new Promise<'given up'>((resolve) => {
      timer = setTimeout(() => resolve('given up'), SWEEP_TIMEOUT_MS)
      timer.unref()
    })
    const pass = Promise.race([work(startedAt, from, (cursor) => (entered = cursor)), givenUp])
      .then((outcome) => {
        if (outcome === 'given up') {
          log('Old messages: a pass ran past 10 min and was given up; the next starts on time')
          return stopped()
        }
        const { retried, swept } = outcome
        const again = retried ? `, ${retried} unused tried again` : ''
        const left = swept.kept ? `, ${swept.kept} left for the next pass` : ''
        const limit = swept.timedOut ? '; stopped at its 10 min limit, the rest waits for the next pass' : ''
        log(
          `Old messages: ${swept.deleted} deleted in ${swept.conversations} conversations, ${Date.now() - startedAt} ms${again}${left}${limit}`,
        )
        if (swept.timedOut) return stopped()
        resumeFrom = undefined
        return true
      })
      .catch((error: unknown) => {
        log(`Old messages: a pass failed (${failureName(error)}); the next one tries again`)
        return stopped()
      })
      .then(note)
      .finally(() => {
        clearTimeout(timer)
        running = null
      })
    running = pass
    return pass
  }

  async function dropIfUnused(message: ArrivingMessage): Promise<boolean> {
    if (!UNUSED_KINDS.has(message.content.kind)) return false
    try {
      await store.conversations.deleteMessageLocally(message.id)
    } catch {
      if (retry.size >= RETRY_LIMIT) {
        const oldest = retry.values().next()
        if (!oldest.done) retry.delete(oldest.value)
      }
      retry.add(message.id)
      log('Old messages: a reaction or a read receipt could not be deleted; the next pass tries again')
    }
    return true
  }

  const interval = setInterval(() => {
    try {
      onTick?.()
    } catch (error) {
      log(`Retention: could not trim the request, refund and quota files (${failureName(error)})`)
    }
    void sweep()
  }, SWEEP_EVERY_MS)
  interval.unref()
  // The start pass.
  void sweep()
  return { dropIfUnused, stop: () => clearInterval(interval), sweep }
}
