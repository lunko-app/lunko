// How long a receipt keeps looking for its payment on the network. A payment that did not go through,
// or that a test network has dropped from its history, is never found: without a limit the screen would
// ask the network every two seconds for as long as it stays open (T-209). The pauses grow from two to
// fifteen seconds, and after a minute and a half the receipt says it did not find the payment and waits
// for the person to check again.

export const RECEIPT_FIRST_PAUSE_MS = 2_000
export const RECEIPT_LONGEST_PAUSE_MS = 15_000
export const RECEIPT_LOOK_LIMIT_MS = 90_000

/**
 * The pause before the next look at a payment the network has not shown yet, measured from when the
 * receipt started looking; false once the limit has passed. The last look lands on the limit itself.
 */
export function receiptPause(waitedMs: number): number | false {
  if (waitedMs >= RECEIPT_LOOK_LIMIT_MS) return false
  const pause = Math.min(RECEIPT_LONGEST_PAUSE_MS, Math.max(RECEIPT_FIRST_PAUSE_MS, Math.round(waitedMs / 2)))
  return Math.min(pause, RECEIPT_LOOK_LIMIT_MS - waitedMs)
}

/** True once the receipt has looked for the whole limit and the network still has not shown the payment. */
export function receiptGaveUp(waitedMs: number): boolean {
  return waitedMs >= RECEIPT_LOOK_LIMIT_MS
}
