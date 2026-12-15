import { type Address, signature as toSignature } from '@solana/kit'

import type { SolanaClient } from '@/features/cluster/data-access/create-solana-client'

import { fromBaseUnits } from './pay-request'
import { readLimit } from './read-limit'

// What a confirmed transaction moved, read from the chain: the facts a Receipt shows and
// the test that a transaction found by its reference is the requested payment.

export interface ChainTransfer {
  from: string
  /** The wallet that received the money; for a token, the owner of the receiving account. */
  to: string
  /** Base units. */
  amount: bigint
  decimals: number
  /** Null for SOL. */
  mint: string | null
  blockTime: number | null
  /** The fee payer, who signed the transaction. */
  feePayer: string
  /** Every account the transaction names, the payment reference among them when it carried one. */
  accounts: readonly string[]
}

export type ChainTransferState =
  { status: 'pending' } | { status: 'failed' } | { status: 'unreadable' } | ({ status: 'confirmed' } & ChainTransfer)

interface ParsedInstruction {
  program?: string
  parsed?: {
    type?: string
    info?: {
      source?: unknown
      destination?: unknown
      lamports?: unknown
      mint?: unknown
      authority?: unknown
      tokenAmount?: { amount?: unknown; decimals?: unknown }
    }
  }
}

interface ParsedAccountKey {
  pubkey?: unknown
  signer?: unknown
}

interface TokenBalance {
  accountIndex?: unknown
  owner?: unknown
}

const asBigInt = (value: unknown): bigint | null =>
  typeof value === 'bigint'
    ? value
    : typeof value === 'number' || (typeof value === 'string' && /^\d+$/.test(value))
      ? BigInt(value)
      : null

/** The one SOL or token transfer inside a transaction, as the chain recorded it. */
export async function readChainTransfer(client: SolanaClient, signature: string): Promise<ChainTransferState> {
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
  const message = transaction.transaction.message as unknown as {
    accountKeys: ParsedAccountKey[]
    instructions: ParsedInstruction[]
  }
  const keys = message.accountKeys.map((key) => (typeof key.pubkey === 'string' ? key.pubkey : String(key)))
  const feePayer = keys[0] ?? ''
  const blockTime = transaction.blockTime === null ? null : Number(transaction.blockTime)

  const transfers = message.instructions.filter(
    (item) =>
      (item.program === 'system' && item.parsed?.type === 'transfer') ||
      ((item.program === 'spl-token' || item.program === 'spl-token-2022') && item.parsed?.type === 'transferChecked'),
  )
  // A LUNKO payment holds exactly one transfer; anything else is not shown as a receipt.
  if (transfers.length !== 1) return { status: 'unreadable' }
  const info = transfers[0]?.parsed?.info
  if (!info || typeof info.source !== 'string' || typeof info.destination !== 'string') return { status: 'unreadable' }

  if (transfers[0]?.program === 'system') {
    const lamports = asBigInt(info.lamports)
    if (lamports === null) return { status: 'unreadable' }
    return {
      accounts: keys,
      amount: lamports,
      blockTime,
      decimals: 9,
      feePayer,
      from: info.source,
      mint: null,
      status: 'confirmed',
      to: info.destination,
    }
  }

  const amount = asBigInt(info.tokenAmount?.amount)
  const decimals = typeof info.tokenAmount?.decimals === 'number' ? info.tokenAmount.decimals : null
  if (amount === null || decimals === null || typeof info.mint !== 'string' || typeof info.authority !== 'string') {
    return { status: 'unreadable' }
  }
  const destinationIndex = keys.indexOf(info.destination)
  const balances = (transaction.meta?.postTokenBalances ?? []) as unknown as TokenBalance[]
  const owner = balances.find((balance) => Number(balance.accountIndex) === destinationIndex)?.owner
  if (typeof owner !== 'string') return { status: 'unreadable' }
  return {
    accounts: keys,
    amount,
    blockTime,
    decimals,
    feePayer,
    from: info.authority,
    mint: info.mint,
    status: 'confirmed',
    to: owner,
  }
}

/** Whether a transfer pays `recipient` at least `amount` of the asset, sent by `payer` when known. */
export function paysRequest(
  transfer: ChainTransfer,
  wanted: { amount: bigint; mint: Address | null; payer?: string; recipient: string },
): boolean {
  if (transfer.to !== wanted.recipient || transfer.mint !== wanted.mint || transfer.amount < wanted.amount) return false
  return wanted.payer === undefined || (transfer.from === wanted.payer && transfer.feePayer === wanted.payer)
}

export function formatTransferAmount(transfer: Pick<ChainTransfer, 'amount' | 'decimals'>): string {
  return fromBaseUnits(transfer.amount, transfer.decimals)
}

export function explorerTxUrl(signature: string, cluster: 'devnet' | 'mainnet-beta'): string {
  return `https://explorer.solana.com/tx/${signature}${cluster === 'devnet' ? '?cluster=devnet' : ''}`
}
