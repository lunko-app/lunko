import { address, type Address } from '@solana/kit'

import type { SolanaClient } from '@/features/cluster/data-access/create-solana-client'

// Every token the wallet holds, for "My money" (P-03, P-15): USDC, SKR and bought stocks as well as
// SOL. Tokenized stocks live under the Token-2022 program, so both token programs are read; a
// bought stock must never vanish from the person's money. One holding per mint, however many
// accounts hold it, and only balances above zero.

export const TOKEN_PROGRAM: Address = address('TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA')
export const TOKEN_2022_PROGRAM: Address = address('TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb')

export interface TokenHolding {
  mint: string
  /** The balance in the token's smallest units. */
  units: bigint
  decimals: number
}

/** One parsed token account, as the network returns it with `jsonParsed`. */
export interface ParsedTokenAccount {
  account: { data: { parsed: { info: { mint: string; tokenAmount: { amount: string; decimals: number } } } } }
}

export function holdingsFrom(accounts: readonly ParsedTokenAccount[]): TokenHolding[] {
  const byMint = new Map<string, TokenHolding>()
  for (const item of accounts) {
    const info = item.account.data.parsed.info
    const units = BigInt(info.tokenAmount.amount)
    if (units === 0n) continue
    const held = byMint.get(info.mint)
    byMint.set(info.mint, { decimals: info.tokenAmount.decimals, mint: info.mint, units: (held?.units ?? 0n) + units })
  }
  return [...byMint.values()]
}

export async function readWalletTokens(client: SolanaClient, owner: Address): Promise<TokenHolding[]> {
  const read = (programId: Address) =>
    client.rpc.getTokenAccountsByOwner(owner, { programId }, { commitment: 'confirmed', encoding: 'jsonParsed' }).send()
  const [classic, extended] = await Promise.all([read(TOKEN_PROGRAM), read(TOKEN_2022_PROGRAM)])
  return holdingsFrom([...classic.value, ...extended.value])
}
