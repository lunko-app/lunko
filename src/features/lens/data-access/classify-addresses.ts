import { type Address, createSolanaRpc } from '@solana/kit'

import { EDGE_RPC_URL } from '@/core/config'

// Before a Living Card opens, the chain says what an address is: a token's mint opens the card,
// a token account opens its token's card, anything else is said in words. Market data is always
// mainnet (H-04), and the call goes through Lunko Edge like every RPC call.

const TOKEN_PROGRAMS = new Set([
  'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA',
  'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb',
])

export type AddressKind = { kind: 'token'; mint: string } | { kind: 'wallet' } | { kind: 'empty' }

interface ParsedAccount {
  owner?: unknown
  data?: unknown
}

/** What one account is, from its jsonParsed form (null when nothing lives at the address). */
export function kindOfAccount(address: string, account: ParsedAccount | null): AddressKind {
  if (!account) return { kind: 'empty' }
  const parsed = (account.data as { parsed?: { type?: unknown; info?: { mint?: unknown } } } | undefined)?.parsed
  if (typeof account.owner === 'string' && TOKEN_PROGRAMS.has(account.owner)) {
    if (parsed?.type === 'mint') return { kind: 'token', mint: address }
    if (parsed?.type === 'account' && typeof parsed.info?.mint === 'string') {
      return { kind: 'token', mint: parsed.info.mint }
    }
  }
  return { kind: 'wallet' }
}

let rpc: ReturnType<typeof createSolanaRpc> | null = null

/** One mainnet call for up to five addresses, in the order given. */
export async function classifyAddresses(addresses: readonly string[]): Promise<AddressKind[]> {
  rpc ??= createSolanaRpc(EDGE_RPC_URL.mainnet)
  const { value } = await rpc
    .getMultipleAccounts(addresses as Address[], { commitment: 'confirmed', encoding: 'jsonParsed' })
    .send()
  return addresses.map((address, index) => kindOfAccount(address, (value[index] as ParsedAccount | null) ?? null))
}
