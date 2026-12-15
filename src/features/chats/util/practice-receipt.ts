import { signature as toSignature } from '@solana/kit'

import type { SolanaClient } from '@/features/cluster/data-access/create-solana-client'
import { READ_LIMIT_MS, readLimit } from '@/features/pay/util/read-limit'

// A Receipt keeps only facts from the chain: who paid whom, how much and when. The app
// sends it after the network confirms the payment, and every reader reads the facts again.

export type PracticeReceipt =
  | { status: 'pending' }
  | { status: 'failed' }
  | { status: 'confirmed'; lamports: bigint; source: string; destination: string; blockTime: number | null }

export type Confirmation = 'confirmed' | 'failed' | 'timeout'

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

/**
 * Waits until the network confirms the payment, at most `timeoutMs`. Each look is held to the time that is left,
 * and a look that fails or runs out is followed by the next one: the wait ends on time whatever the network does.
 */
export async function waitForConfirmation(
  client: SolanaClient,
  signature: string,
  timeoutMs = 60_000,
): Promise<Confirmation> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    try {
      const {
        value: [status],
      } = await client.rpc
        .getSignatureStatuses([toSignature(signature)])
        .send(readLimit(Math.min(READ_LIMIT_MS, deadline - Date.now())))
      if (status?.err) return 'failed'
      if (status?.confirmationStatus === 'confirmed' || status?.confirmationStatus === 'finalized') return 'confirmed'
    } catch {
      // A look that failed or ran out: the next one tries again, within the same limit.
    }
    if (Date.now() >= deadline) break
    await sleep(Math.min(1_500, Math.max(0, deadline - Date.now())))
  }
  return 'timeout'
}

interface ParsedInstruction {
  program?: string
  parsed?: { type?: string; info?: { source?: unknown; destination?: unknown; lamports?: unknown } }
}

/** The SOL transfer inside a confirmed transaction, read from the chain. */
export async function readPracticeReceipt(client: SolanaClient, signature: string): Promise<PracticeReceipt> {
  // Version 1 is the newest the network serves; asking for less makes the RPC refuse a newer transaction.
  const transaction = await client.rpc
    .getTransaction(toSignature(signature), {
      commitment: 'confirmed',
      encoding: 'jsonParsed',
      maxSupportedTransactionVersion: 1,
    })
    .send(readLimit())
  if (!transaction) return { status: 'pending' }
  if (transaction.meta?.err) return { status: 'failed' }
  const instructions = transaction.transaction.message.instructions as unknown as ParsedInstruction[]
  const transfer = instructions.find((item) => item.program === 'system' && item.parsed?.type === 'transfer')?.parsed
    ?.info
  if (!transfer || typeof transfer.source !== 'string' || typeof transfer.destination !== 'string') {
    return { status: 'failed' }
  }
  const lamports = transfer.lamports
  if (typeof lamports !== 'bigint' && typeof lamports !== 'number') return { status: 'failed' }
  return {
    blockTime: transaction.blockTime === null ? null : Number(transaction.blockTime),
    destination: transfer.destination,
    lamports: BigInt(lamports),
    source: transfer.source,
    status: 'confirmed',
  }
}

/** 1000000n -> "0.001" */
export function lamportsToSol(lamports: bigint): string {
  const whole = lamports / 1_000_000_000n
  const fraction = (lamports % 1_000_000_000n).toString().padStart(9, '0').replace(/0+$/, '')
  return fraction ? `${whole}.${fraction}` : `${whole}`
}

export function explorerUrl(signature: string): string {
  return `https://explorer.solana.com/tx/${signature}?cluster=devnet`
}
