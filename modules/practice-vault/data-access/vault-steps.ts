import type { ChainState } from './vault-chain'

export type Step = 'connect' | 'create' | 'deposit' | 'request' | 'wallet' | 'key' | 'wait' | 'payout'

/** Lamports as a decimal SOL string, exact. */
export function solString(lamports: bigint): string {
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
