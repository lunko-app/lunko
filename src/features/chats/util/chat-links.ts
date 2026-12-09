import { isAddress as isSolanaAddress } from '@solana/kit'

import { type PayCluster, parsePayRequest, type PayRequest } from '@/features/pay/util/pay-request'

// Links inside chat texts that the app shows as cards. A message carries only an identifier:
// a Living Card names the asset by its contract address and every reader fetches fresh data
// (A-10); a payment request names the recipient and the amount; a payment notice names the
// transaction. Other messengers show the plain link.

const LAMPORTS_PER_SOL = 1_000_000_000n
const REQUEST_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

export type ChatLink =
  | { kind: 'asset'; network: 'solana'; mint: string }
  /** The older practice request without a signature: SOL on the practice network only. */
  | { kind: 'request'; cluster: 'devnet'; recipient: string; amountSol: string; lamports: bigint }
  /** A Verified Request: the recipient's wallet signed every field (FINANCE «Перевірений запит»). */
  | { kind: 'verified-request'; request: PayRequest }
  | { kind: 'paid'; cluster: PayCluster; signature: string; requestId?: string }
  /** The other person asks for this person's wallet address, to send money (UX_FLOWS F-08). */
  | { kind: 'wallet-ask' }
  /** A person shared their wallet address with this chat; the reader checks it against @name on Edge. */
  | { kind: 'wallet'; address: string }

/** The link pattern already allows only the base58 alphabet; an address is 32 to 44 of them. */
function isAddress(value: string): boolean {
  return value.length >= 32 && value.length <= 44
}

/** "0.001" -> 1000000n. At most 9 decimals; no exponent, no sign. */
export function solToLamports(text: string): bigint | null {
  const match = /^(\d{1,9})(?:\.(\d{1,9}))?$/.exec(text)
  if (!match) return null
  const whole = BigInt(match[1] ?? '0')
  const fraction = BigInt((match[2] ?? '').padEnd(9, '0'))
  const lamports = whole * LAMPORTS_PER_SOL + fraction
  return lamports > 0n ? lamports : null
}

// Parsed by pattern, not by URL: custom schemes parse differently across JavaScript engines.
const LINK = /^lunko:\/\/(asset|request|paid)\/(solana|solana-devnet)\/([1-9A-HJ-NP-Za-km-z]+)(?:\?([^#\s]*))?$/

function queryOf(text: string | undefined): Map<string, string> {
  const query = new Map<string, string>()
  for (const pair of (text ?? '').split('&')) {
    const [key, value = ''] = pair.split('=')
    if (key) query.set(key, value)
  }
  return query
}

const WALLET_ASK = 'lunko://ask/wallet'
const WALLET_LINK = /^lunko:\/\/wallet\/solana\/([1-9A-HJ-NP-Za-km-z]{32,44})$/

export function parseChatLink(text: string): ChatLink | null {
  const trimmed = text.trim()
  if (trimmed === WALLET_ASK) return { kind: 'wallet-ask' }
  const wallet = WALLET_LINK.exec(trimmed)
  if (wallet?.[1] && isSolanaAddress(wallet[1])) return { address: wallet[1], kind: 'wallet' }
  const match = LINK.exec(trimmed)
  if (!match) return null
  const [, kind, network, id = '', search] = match

  if (kind === 'asset' && network === 'solana' && isAddress(id) && !search) {
    return { kind: 'asset', mint: id, network: 'solana' }
  }
  if (kind === 'request' && (network === 'solana' || network === 'solana-devnet') && queryOf(search).has('proof')) {
    const request = parsePayRequest(network, id, queryOf(search))
    return request ? { kind: 'verified-request', request } : null
  }
  if (kind === 'request' && network === 'solana-devnet' && isAddress(id)) {
    const query = queryOf(search)
    const amountSol = query.get('amount') ?? ''
    const lamports = solToLamports(amountSol)
    if (!lamports || (query.get('token') ?? 'SOL') !== 'SOL') return null
    return { amountSol, cluster: 'devnet', kind: 'request', lamports, recipient: id }
  }
  if (kind === 'paid' && id.length >= 64 && id.length <= 90) {
    const query = queryOf(search)
    const requestId = query.get('id')
    if ([...query.keys()].some((key) => key !== 'id') || (requestId !== undefined && !REQUEST_ID.test(requestId))) {
      return null
    }
    const cluster: PayCluster = network === 'solana' ? 'mainnet-beta' : 'devnet'
    return requestId ? { cluster, kind: 'paid', requestId, signature: id } : { cluster, kind: 'paid', signature: id }
  }
  return null
}

/** A Living Card in a message: only the asset's contract address; every reader fetches fresh data (A-10). */
export function assetLink(mint: string): string {
  return `lunko://asset/solana/${mint}`
}

/** The payment notice the payer sends back after the network confirmed the payment. */
export function paidLink(signature: string, cluster: PayCluster = 'devnet', requestId?: string): string {
  const network = cluster === 'mainnet-beta' ? 'solana' : 'solana-devnet'
  return `lunko://paid/${network}/${signature}${requestId ? `?id=${requestId}` : ''}`
}

/** Asks the other person to share a wallet address, so this person can send them money. */
export function walletAskLink(): string {
  return WALLET_ASK
}

/** This person's wallet address, shared with one chat on their own tap. One address serves both networks. */
export function walletLink(address: string): string {
  return `lunko://wallet/solana/${address}`
}

export function shortAddress(value: string): string {
  return value.length > 12 ? `${value.slice(0, 4)}…${value.slice(-4)}` : value
}
