import {
  pipe,
  setTransactionMessageComputeUnitLimit,
  setTransactionMessageComputeUnitPrice,
  setTransactionMessageLoadedAccountsDataSizeLimit,
  setTransactionMessagePriorityFeeLamports,
  type TransactionMessage,
} from '@solana/kit'

// What a step of the practice vault costs in fees. Every transaction carries its own compute limit and
// price, so the fee is known before the wallet opens and the review can show it exactly. The Seeker's
// own wallet added a priority fee of its own to transactions that set none.

/** What one signature costs on Solana, before any priority fee. Each vault transaction has one: the wallet's. */
const SIGNATURE_FEE = 5_000n

/**
 * The price of a compute unit, in micro-lamports: the rate the Seeker's own wallet added on devnet to
 * transactions that set none. So the fee stays the same if a wallet applies that rate to the same limit.
 */
export const COMPUTE_UNIT_PRICE = 100_000n

/**
 * The compute units each step may use. Measured on devnet: create 1,115,556; the request with the
 * wallet's approval 64,778; the wallet's approval alone 17,792; the key's approval 280,999; the payout
 * 38,874; a top-up 450. Each limit leaves room for the variation seen between vaults.
 */
export const COMPUTE_UNITS = {
  create: 1_300_000,
  deposit: 1_000,
  key: 330_000,
  payout: 50_000,
  request: 90_000,
  wallet: 40_000,
} as const

/** The priority fee of a transaction with this compute limit, in lamports, rounded up as the network does. */
export function priorityFee(units: number): bigint {
  return (BigInt(units) * COMPUTE_UNIT_PRICE + 999_999n) / 1_000_000n
}

/** The network fee of one vault transaction: its one signature and its priority fee. */
export function networkFee(units: number): bigint {
  return SIGNATURE_FEE + priorityFee(units)
}

/**
 * What the review shows as taken from the wallet, given the simulated change of its balance (null when the chain
 * cannot say). A payout brings money in, so the simulation shows a gain: only the fee leaves the wallet then.
 */
export function fromWallet(charge: bigint | null, fee: bigint): bigint | null {
  if (charge === null) return null
  return charge < fee ? fee : charge
}

type V0Message = Parameters<typeof setTransactionMessageComputeUnitPrice>[1]
type V1Message = Parameters<typeof setTransactionMessagePriorityFeeLamports>[1]

/**
 * Puts the compute limit and the price on a message. A v1 message carries them in its config (a limit
 * left out would be zero) and its priority fee as a total; a v0 message carries Compute Budget instructions.
 */
export function withBudget<T extends TransactionMessage>(message: T, v1: boolean, units: number): T {
  if (v1) {
    return pipe(
      message as unknown as V1Message,
      (m) => setTransactionMessageComputeUnitLimit(units, m),
      (m) => setTransactionMessageLoadedAccountsDataSizeLimit(64 * 1024 * 1024, m),
      (m) => setTransactionMessagePriorityFeeLamports(priorityFee(units), m),
    ) as unknown as T
  }
  return pipe(
    message as unknown as V0Message,
    (m) => setTransactionMessageComputeUnitLimit(units, m),
    (m) => setTransactionMessageComputeUnitPrice(COMPUTE_UNIT_PRICE, m),
  ) as unknown as T
}
