import { type Address, getAddressDecoder, isAddress } from '@solana/kit'

import { mintOf } from './pay-assets'

// A Verified request (MESSAGING `lunko.pay.request`, FINANCE «Перевірений запит»). The chat carries
// it as a `lunko://request/...` link whose fields are the schema's; the Solana Pay transfer request
// is derived from them. `proof` is the recipient wallet's Ed25519 signature over `proofText`, so a
// reader can tell that whoever holds the recipient address asked for exactly this payment.

export type PayCluster = 'devnet' | 'mainnet-beta'
export type PayCurrency = 'USDC' | 'SOL' | 'SKR'

export interface PayRequestFields {
  requestId: string
  cluster: PayCluster
  recipient: Address
  /** Token units as typed, e.g. "5" or "0.001"; never a fiat amount (A-10). */
  amount: string
  currency: PayCurrency
  /** The token's mint; null for SOL. */
  mint: Address | null
  /** Solana Pay reference: a fresh key that lets anyone find this payment on the chain. */
  reference: Address
  /** The requester's @name, checked by the reader against the registry. */
  handle: string
  skr?: string
  expiresAt?: string
}

export interface PayRequest extends PayRequestFields {
  /** Base58 Ed25519 signature of the recipient wallet over `proofText`. */
  proof: string
}

const CURRENCIES: readonly PayCurrency[] = ['USDC', 'SOL', 'SKR']
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
const HANDLE = /^[a-z0-9_]{4,20}$/
const AMOUNT = /^(\d{1,12})(?:\.(\d{1,9}))?$/
const SKR = /^[a-z0-9-]{1,63}\.skr$/
const SIGNATURE = /^[1-9A-HJ-NP-Za-km-z]{64,90}$/

/** The text the recipient's wallet signs. Short printable ASCII, so a hardware wallet can show it. */
export function proofText(request: PayRequestFields): string {
  return [
    'LUNKO payment request v1',
    `id: ${request.requestId}`,
    `network: ${request.cluster}`,
    `to: ${request.recipient}`,
    `amount: ${request.amount} ${request.currency}`,
    `mint: ${request.mint ?? 'native'}`,
    `reference: ${request.reference}`,
    `from: @${request.handle}`,
    ...(request.skr ? [`skr: ${request.skr}`] : []),
    ...(request.expiresAt ? [`expires: ${request.expiresAt}`] : []),
  ].join('\n')
}

/** "5" with 6 decimals -> 5000000n. Null for anything that is not a positive amount with at most `decimals` places. */
export function toBaseUnits(amount: string, decimals: number): bigint | null {
  const match = AMOUNT.exec(amount)
  if (!match) return null
  const fraction = match[2] ?? ''
  if (fraction.length > decimals) return null
  const units = BigInt(match[1] ?? '0') * 10n ** BigInt(decimals) + BigInt(fraction.padEnd(decimals, '0') || '0')
  return units > 0n ? units : null
}

/** 5000000n with 6 decimals -> "5". */
export function fromBaseUnits(units: bigint, decimals: number): string {
  const scale = 10n ** BigInt(decimals)
  const whole = units / scale
  const fraction = (units % scale).toString().padStart(decimals, '0').replace(/0+$/, '')
  return fraction ? `${whole}.${fraction}` : `${whole}`
}

export function newReference(): Address {
  const bytes = new Uint8Array(32)
  crypto.getRandomValues(bytes)
  return getAddressDecoder().decode(bytes)
}

export function newRequestId(): string {
  const bytes = new Uint8Array(16)
  crypto.getRandomValues(bytes)
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x40
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

/** The Solana Pay transfer request for these fields (A-06). No `memo`: LUNKO never sends one. */
export function solanaPayUrl(request: PayRequestFields): string {
  const query = [`amount=${request.amount}`]
  if (request.mint) query.push(`spl-token=${request.mint}`)
  query.push(`reference=${request.reference}`)
  query.push(`label=${encodeURIComponent(`@${request.handle}`)}`)
  return `solana:${request.recipient}?${query.join('&')}`
}

const NETWORK_SEGMENT: Record<PayCluster, string> = { devnet: 'solana-devnet', 'mainnet-beta': 'solana' }

export function payRequestLink(request: PayRequest): string {
  const query: [string, string][] = [
    ['id', request.requestId],
    ['amount', request.amount],
    ['currency', request.currency],
    ...(request.mint ? ([['mint', request.mint]] as [string, string][]) : []),
    ['reference', request.reference],
    ['handle', request.handle],
    ...(request.skr ? ([['skr', request.skr]] as [string, string][]) : []),
    ...(request.expiresAt ? ([['exp', request.expiresAt]] as [string, string][]) : []),
    ['proof', request.proof],
  ]
  const search = query.map(([key, value]) => `${key}=${encodeURIComponent(value)}`).join('&')
  return `lunko://request/${NETWORK_SEGMENT[request.cluster]}/${request.recipient}?${search}`
}

function decoded(value: string | undefined): string | undefined {
  if (value === undefined) return undefined
  try {
    return decodeURIComponent(value)
  } catch {
    return undefined
  }
}

/**
 * The fields of a request link's query, or null when any field is missing or malformed. The proof
 * is not checked here: `verifyPayRequest` does that.
 */
export function parsePayRequest(
  network: 'solana' | 'solana-devnet',
  recipient: string,
  query: Map<string, string>,
): PayRequest | null {
  const get = (key: string) => decoded(query.get(key))
  const requestId = get('id') ?? ''
  const amount = get('amount') ?? ''
  const currency = get('currency') as PayCurrency | undefined
  const mint = get('mint')
  const reference = get('reference') ?? ''
  const handle = get('handle') ?? ''
  const skr = get('skr')
  const expiresAt = get('exp')
  const proof = get('proof') ?? ''
  if (!UUID.test(requestId) || !AMOUNT.test(amount) || !currency || !CURRENCIES.includes(currency)) return null
  if (!isAddress(recipient) || !isAddress(reference) || !HANDLE.test(handle) || !SIGNATURE.test(proof)) return null
  if ((currency === 'SOL') !== (mint === undefined)) return null
  if (mint !== undefined && !isAddress(mint)) return null
  if (skr !== undefined && !SKR.test(skr)) return null
  if (expiresAt !== undefined && Number.isNaN(Date.parse(expiresAt))) return null
  const cluster: PayCluster = network === 'solana' ? 'mainnet-beta' : 'devnet'
  // The currency is named by its mint on that network: SKR exists only in real money (H-07), and
  // "5 USDC" with another token's mint is refused, so a payer never sends something else.
  if ((mint ?? null) !== mintOf(cluster, currency)) return null
  return {
    amount,
    cluster,
    currency,
    handle,
    mint: (mint as Address | undefined) ?? null,
    proof,
    recipient: recipient as Address,
    reference: reference as Address,
    requestId,
    ...(skr ? { skr } : {}),
    ...(expiresAt ? { expiresAt } : {}),
  }
}

export function isExpired(request: PayRequestFields, now: number = Date.now()): boolean {
  return request.expiresAt !== undefined && Date.parse(request.expiresAt) <= now
}
