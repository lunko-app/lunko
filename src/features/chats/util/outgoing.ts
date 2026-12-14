import type { MessagingText } from '@/adapters/messaging/xmtp'

/**
 * The texts still on their way out once the server's copy of one sent from here has arrived: the first
 * with the same words goes, so two equal texts leave one by one.
 */
export function withoutEcho(outgoing: MessagingText[], echo: MessagingText): MessagingText[] {
  const index = outgoing.findIndex((item) => item.text === echo.text)
  return index < 0 ? outgoing : outgoing.filter((_, at) => at !== index)
}

/**
 * Runs `work` once everything queued before it has gone out or failed, so texts arrive in the order they
 * were written; `queue` is the new end of the line.
 */
export function afterQueue<T>(
  queue: Promise<unknown>,
  work: () => Promise<T>,
): { done: Promise<T>; queue: Promise<unknown> } {
  const done = queue.then(work)
  return { done, queue: done.catch(() => undefined) }
}
