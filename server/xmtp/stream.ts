// Mia's message stream: every message goes to handle(), one at a time. A message whose handling
// throws is logged by the kind of failure only and skipped, so one bad message never stops her (and
// never puts her machine in a restart loop). The stream itself failing or ending on its own stops
// her with exit code 1, with one line that says why, and the platform starts her again; only a
// stop she was asked for (SIGINT, SIGTERM) ends with 0.

import { failureName } from './retention.ts'

export interface ReadMessagesOptions<M> {
  /** Opens the stream; called again after a reader that was held elsewhere. */
  open: () => AsyncIterable<M>
  handle: (message: M) => Promise<void>
  /** Aborted when she is asked to stop. */
  signal: AbortSignal
  /** One line each, never a word of a message or an identifier. */
  log: (line: string) => void
  /** True once a stream is open, false once it is not (for /health). */
  streaming: (open: boolean) => void
  /** The SDK allows one reader per database: a Mia stopped a moment ago may still hold it. */
  heldElsewhere: (error: unknown) => boolean
  sleep?: (ms: number) => Promise<void>
  /** Before opening again a reader that was held elsewhere. */
  retryMs?: number
}

/** Reads until asked to stop, or until the stream fails or ends; resolves to the exit code. */
export async function readMessages<M>(options: ReadMessagesOptions<M>): Promise<0 | 1> {
  const { handle, heldElsewhere, log, open, signal, streaming } = options
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)))
  const retryMs = options.retryMs ?? 10_000
  while (!signal.aborted) {
    try {
      const stream = open()
      streaming(true)
      for await (const message of stream) {
        try {
          await handle(message)
        } catch (error) {
          // Named by kind only, as retention.ts does: a message could quote what it failed on.
          log(`A message could not be handled (${failureName(error)}); the next one goes on`)
        }
      }
    } catch (error) {
      streaming(false)
      if (signal.aborted) return 0
      if (!heldElsewhere(error)) {
        log(`The message stream failed (${failureName(error)}); stopping with exit code 1 to be started again`)
        return 1
      }
      log(`The message reader is still held by a Mia that stopped a moment ago; retrying in ${retryMs / 1000} s`)
      await sleep(retryMs)
      continue
    }
    streaming(false)
    if (signal.aborted) return 0
    log('The message stream ended on its own; stopping with exit code 1 to be started again')
    return 1
  }
  return 0
}
