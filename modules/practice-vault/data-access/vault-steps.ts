import type { ChainState, PayoutRequest } from './vault-chain'

export type Step = 'connect' | 'create' | 'deposit' | 'request' | 'wallet' | 'key' | 'wait' | 'payout'

/** The steps the screen lists, in order; connecting a wallet and topping the vault up are not among them. */
export const LISTED_STEPS = ['create', 'request', 'wallet', 'key', 'wait', 'payout'] as const satisfies readonly Step[]
export type ListedStep = (typeof LISTED_STEPS)[number]
export type StepMark = 'done' | 'now' | 'later'

/** Lamports as a decimal SOL string, exact, a minus sign before a negative amount. */
export function solString(lamports: bigint): string {
  if (lamports < 0n) return `-${solString(-lamports)}`
  const whole = lamports / 1_000_000_000n
  const fraction = (lamports % 1_000_000_000n).toString().padStart(9, '0').replace(/0+$/, '')
  return fraction ? `${whole}.${fraction}` : `${whole}`
}

/** Which step the vault is at, from the chain alone: the phone keeps no progress of its own. */
export function stepOf(record: { settings?: string } | null, chain: ChainState | null, clusterNow: number): Step {
  if (!record?.settings || !chain?.vault) return 'create'
  const request = chain.vault.request
  if (request?.status === 'Active') return request.approvedByWallet ? 'key' : 'wallet'
  if (request?.status === 'Approved') {
    return clusterNow < Number(request.approvedAt ?? 0n) + chain.vault.timeLock ? 'wait' : 'payout'
  }
  return chain.vault.lamports > 0n ? 'request' : 'deposit'
}

/**
 * How the list of steps reads. A payout ends a round: while the vault stays empty, every step reads as
 * done and the screen says the money was paid out. Money put back starts a new round that reads exactly
 * as the first one did: only the vault itself is done, the last round's steps are not.
 */
export function roundOf(
  step: Step,
  lastRequest: PayoutRequest['status'] | null,
): { paidOut: boolean; marks: Record<ListedStep, StepMark> } {
  const paidOut = step === 'deposit' && lastRequest === 'Executed'
  // Between payouts the vault waits for the person: for money to put in, or for a payout to ask for.
  const between = step === 'deposit' || step === 'request'
  const at = (LISTED_STEPS as readonly Step[]).indexOf(step)
  const markOf = (s: ListedStep, i: number): StepMark => {
    if (paidOut) return 'done'
    if (between) return s === 'create' ? 'done' : 'later'
    return i < at ? 'done' : i === at ? 'now' : 'later'
  }
  const marks = Object.fromEntries(LISTED_STEPS.map((s, i) => [s, markOf(s, i)])) as Record<ListedStep, StepMark>
  return { marks, paidOut }
}
