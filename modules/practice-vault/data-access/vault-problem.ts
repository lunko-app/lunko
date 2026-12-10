import { NotConfirmed, WalletDidNotSend } from './vault-chain'

/** The problems a failed step of the vault can show; the words are in practice-vault-copy.ts. */
export type VaultProblem = 'wallet' | 'notConfirmed' | 'tooEarly' | 'notEnough' | 'generic'

/**
 * Which problem a failed step shows. Every refusal by the wallet reads as one problem: the Seeker's
 * wallet refuses a transaction for another network by closing its sheet, and the app then receives the
 * same cancellation as when the person closes the sheet, so the two cannot be told apart.
 */
export function problemOf(error: unknown): VaultProblem {
  if (error instanceof WalletDidNotSend) return 'wallet'
  if (error instanceof NotConfirmed) return 'notConfirmed'
  const message = error instanceof Error ? error.message : String(error)
  if (/TimeLockNotReleased/.test(message)) return 'tooEarly'
  if (/insufficient/i.test(message)) return 'notEnough'
  return 'generic'
}

/** Whether the problem comes with the (i) on switching the wallet's network: the wallet's refusal only. */
export function withNetworkHint(problem: VaultProblem | null): boolean {
  return problem === 'wallet'
}
