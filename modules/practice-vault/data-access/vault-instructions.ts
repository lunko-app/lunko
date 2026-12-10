import { type Address, AccountRole, address } from '@solana/kit'

import { concat, u32, u64 } from './bytes'
import * as S from './squads'
import * as V from './vector'

// What each step of the practice vault puts in a transaction. Pure functions: the screen reads the
// chain, these build the instructions, the person's wallet signs and pays.

/** Vector, the ML-DSA-44 verifier program, as deployed on devnet from the pq-vault build. */
export const VECTOR_PROGRAM = address('AGR8e7yDMq6QesW44AuqahyXcjRSA33dUEH21Wn87Ly')
export const TIME_LOCK_SECONDS = 30
export const THRESHOLD = 2
/** Practice SOL the vault starts with. */
export const VAULT_DEPOSIT = 20_000_000n

export function systemTransfer(from: Address, to: Address, lamports: bigint): V.Ix {
  return {
    programAddress: V.SYSTEM_PROGRAM,
    accounts: [
      { address: from, role: AccountRole.WRITABLE_SIGNER },
      { address: to, role: AccountRole.WRITABLE },
    ],
    data: concat(u32(2), u64(lamports)),
  }
}

/** The two members: the wallet may do everything, the phone's key may only vote. */
export const members = (wallet: Address, pqAccount: Address): S.Member[] => [
  { key: wallet, mask: S.Permission.All },
  { key: pqAccount, mask: S.Permission.Vote },
]

/** One v1 transaction: the key's account (when new), the vault and its first practice money. */
export function createVault(p: {
  wallet: Address
  pqAccount: Address
  publicKey: Uint8Array
  needsKeyAccount: boolean
  programConfig: Address
  treasury: Address
  settings: Address
  vault: Address
}): V.Ix[] {
  return [
    ...(p.needsKeyAccount ? V.initializeInstructions(VECTOR_PROGRAM, p.wallet, p.pqAccount, p.publicKey) : []),
    S.createSmartAccount({
      programConfig: p.programConfig,
      treasury: p.treasury,
      creator: p.wallet,
      settings: p.settings,
      threshold: THRESHOLD,
      members: members(p.wallet, p.pqAccount),
      timeLock: TIME_LOCK_SECONDS,
    }),
    systemTransfer(p.wallet, p.vault, VAULT_DEPOSIT),
  ]
}

/** The payout the vault makes: always to the wallet that owns it. */
export const payoutInstruction = (vault: Address, wallet: Address, lamports: bigint) =>
  systemTransfer(vault, wallet, lamports)

/** The request and the wallet's own confirmation (1 of 2), in one transaction. */
export function requestPayout(p: {
  settings: Address
  vault: Address
  wallet: Address
  index: bigint
  transaction: Address
  proposal: Address
  lamports: bigint
}): V.Ix[] {
  const message = S.vaultMessage(p.vault, [payoutInstruction(p.vault, p.wallet, p.lamports)])
  return [
    S.createTransaction({ settings: p.settings, transaction: p.transaction, creator: p.wallet, message }),
    S.createProposal({ settings: p.settings, proposal: p.proposal, creator: p.wallet, transactionIndex: p.index }),
    S.approveProposal({ settings: p.settings, signer: p.wallet, proposal: p.proposal }),
  ]
}

/** The wallet's confirmation alone, when a request is still waiting for it. */
export const walletApproval = (settings: Address, wallet: Address, proposal: Address) => [
  S.approveProposal({ settings, signer: wallet, proposal }),
]

/**
 * Confirmation 2 of 2: the phone's ML-DSA-44 key approves through Vector. `sign` gets the 39-byte
 * Vector message and returns the signature from the native module. One v1 transaction; the wallet
 * pays its fee.
 */
export async function pqApproval(p: {
  wallet: Address
  pqAccount: Address
  settings: Address
  proposal: Address
  nonce: Uint8Array
  sign: (message: Uint8Array) => Promise<Uint8Array>
}): Promise<V.Ix[]> {
  const pass = V.passthroughInstruction(VECTOR_PROGRAM, p.pqAccount, [
    S.approveProposal({ settings: p.settings, signer: p.pqAccount, proposal: p.proposal }),
  ])
  const placeholder = V.advanceInstruction(VECTOR_PROGRAM, p.pqAccount, V.placeholderSignature())
  const message = await V.advanceMessage([placeholder, pass], 0, p.wallet)
  const signature = await p.sign(await V.signedMessage(message, p.nonce, p.pqAccount))
  return [V.advanceInstruction(VECTOR_PROGRAM, p.pqAccount, signature), pass]
}

/** The payout, once both have confirmed and the time lock has passed. */
export function executePayout(p: {
  settings: Address
  proposal: Address
  transaction: Address
  vault: Address
  wallet: Address
  lamports: bigint
}): V.Ix[] {
  return [
    S.executeTransaction({
      settings: p.settings,
      proposal: p.proposal,
      transaction: p.transaction,
      signer: p.wallet,
      messageAccounts: S.vaultMessageAccounts(p.vault, [payoutInstruction(p.vault, p.wallet, p.lamports)]),
    }),
  ]
}
