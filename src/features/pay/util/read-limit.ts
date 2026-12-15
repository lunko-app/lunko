/** How long one read from the network may take on a payment path before it counts as failed. */
export const READ_LIMIT_MS = 15_000

/**
 * Send options that give up a network read after `ms`. The phone's network calls have no time limit of their own,
 * and one read that hangs would hold a payment's own limits for good (the wait for the network, the check after the
 * wallet, a receipt's look): the loop that asked for it never gets its turn again. A read that ran out fails like a
 * dropped connection, which every loop already treats as "look again". Reads only: nothing here sends a payment.
 */
export function readLimit(ms: number = READ_LIMIT_MS): { abortSignal: AbortSignal } {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), Math.max(1, ms))
  // In a test run the pending timer must not keep the process alive.
  ;(timer as { unref?: () => void }).unref?.()
  return { abortSignal: controller.signal }
}
