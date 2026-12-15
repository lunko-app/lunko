import { SYSTEM_PROGRAM } from '@/features/swap/util/swap-check'

// The check the phone makes on its own, from the transaction's bytes alone: no server answers any part of it. The
// simulation that follows runs on a node reached through Lunko Edge; this part does not, so a server that lied
// about the simulation still could not pass a transaction that, at its top level, moves the wallet's money, hands
// its tokens to someone else or asks another signer. What runs inside a program call is seen by the simulation only.

const TOKEN_PROGRAMS: ReadonlySet<string> = new Set([
  'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA',
  'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb',
])

/** Token instructions by their first byte, with the place of the account that authorises them. */
const TOKEN_AUTHORITY_AT: ReadonlyMap<number, number> = new Map([
  [3, 2], // Transfer: source, destination, owner
  [4, 2], // Approve: source, delegate, owner
  [6, 1], // SetAuthority: account, current authority
  [8, 2], // Burn: account, mint, owner
  [12, 3], // TransferChecked: source, mint, destination, owner
  [13, 3], // ApproveChecked: source, mint, delegate, owner
  [15, 2], // BurnChecked: account, mint, owner
])
const CLOSE_ACCOUNT = 9 // account, destination, owner

export interface CompiledSwapMessage {
  header: { numSignerAccounts: number }
  staticAccounts: readonly string[]
  instructions: readonly { programAddressIndex: number; accountIndices?: readonly number[]; data?: ArrayLike<number> }[]
}

export type OwnCheckProblem = 'not_signer' | 'other_signer' | 'moves_sol' | 'moves_tokens' | 'closes_elsewhere'

/**
 * Null when the top level of the transaction leaves the wallet alone apart from signing; otherwise what it does.
 * `coSigned` is a stock order Edge sends on, which a market maker signs too.
 */
export function ownSwapCheck(message: CompiledSwapMessage, wallet: string, coSigned: boolean): OwnCheckProblem | null {
  const keys = message.staticAccounts
  const signers = keys.slice(0, message.header.numSignerAccounts)
  if (!signers.includes(wallet)) return 'not_signer'
  // An ordinary swap is the wallet's alone: it pays the fee and is the only signer.
  if (!coSigned && (signers.length !== 1 || keys[0] !== wallet)) return 'other_signer'
  const keyAt = (index: number | undefined) => (index === undefined ? undefined : keys[index])
  for (const instruction of message.instructions) {
    const program = keys[instruction.programAddressIndex]
    const accounts = (instruction.accountIndices ?? []).map(keyAt)
    const first = instruction.data?.[0]
    if (program === SYSTEM_PROGRAM && accounts.includes(wallet)) return 'moves_sol'
    if (program !== undefined && TOKEN_PROGRAMS.has(program) && first !== undefined) {
      const authorityAt = TOKEN_AUTHORITY_AT.get(first)
      if (authorityAt !== undefined && accounts[authorityAt] === wallet) return 'moves_tokens'
      if (first === CLOSE_ACCOUNT && accounts[2] === wallet && accounts[1] !== wallet) return 'closes_elsewhere'
    }
  }
  return null
}
