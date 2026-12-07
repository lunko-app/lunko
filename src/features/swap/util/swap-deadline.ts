// When a sent swap can no longer land. A transaction stays valid until 150 blocks past the block of the
// blockhash it carries. The provider's order names the last valid height of its own blockhash, but the
// wallet may sign with a newer one, so LUNKO also reads the chain's height the moment the wallet returns
// and waits 150 blocks past that. Without that height nobody can say the swap did not happen.

/** Blocks a transaction stays valid after the block of its blockhash. */
export const BLOCKHASH_BLOCKS = 150n

/** The last block height a sent swap can land in; null when it cannot be known. */
export function landingDeadline(lastValidBlockHeight: number | null, heightOnReturn: bigint | null): bigint | null {
  if (heightOnReturn === null) return null
  const ours = heightOnReturn + BLOCKHASH_BLOCKS
  const provider = lastValidBlockHeight === null ? 0n : BigInt(lastValidBlockHeight)
  return provider > ours ? provider : ours
}

/** True once the finalized chain is past the deadline: from then on the swap can no longer land. */
export function pastDeadline(finalizedHeight: bigint, deadline: bigint | null): boolean {
  return deadline !== null && finalizedHeight > deadline
}
