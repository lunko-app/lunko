import {
  type Address,
  createDefaultRpcTransport,
  createSolanaRpcFromTransport,
  isSolanaError,
  type RpcTransport,
} from '@solana/kit'

import { EDGE_RPC_URL } from '@/core/config'
import { EdgeUnreachableError } from '@/features/account/data-access/edge-account'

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

/**
 * Edge's RPC route, where a request that got no answer is the phone being offline. Expo's fetch
 * throws its own error for that, not the platform's TypeError, so the line is drawn here: an answer,
 * even an error one, comes back as a SolanaError (or a body that is not JSON); anything else thrown
 * on the way is EdgeUnreachableError, as for every other Edge call.
 */
export function edgeRpcTransport(http: RpcTransport): RpcTransport {
  return async <TResponse>(config: Parameters<RpcTransport>[0]) => {
    try {
      return await http<TResponse>(config)
    } catch (error) {
      if (config.signal?.aborted || isSolanaError(error) || error instanceof SyntaxError) throw error
      throw new EdgeUnreachableError()
    }
  }
}

let rpc: ReturnType<typeof createSolanaRpcFromTransport<RpcTransport>> | null = null

/** One mainnet call for up to five addresses, in the order given. */
export async function classifyAddresses(addresses: readonly string[]): Promise<AddressKind[]> {
  rpc ??= createSolanaRpcFromTransport(edgeRpcTransport(createDefaultRpcTransport({ url: EDGE_RPC_URL.mainnet })))
  const { value } = await rpc
    .getMultipleAccounts(addresses as Address[], { commitment: 'confirmed', encoding: 'jsonParsed' })
    .send()
  return addresses.map((address, index) => kindOfAccount(address, (value[index] as ParsedAccount | null) ?? null))
}
