// Mia's Verified Requests, word for word as the app reads them (src/features/pay/util/pay-request.ts):
// the same fields, the same text her wallet signs, the same link. A change here without the same
// change in the app makes every request from Mia fail its signature check.

import { randomBytes, randomUUID, sign, type KeyObject } from 'node:crypto'

export type PayCluster = 'devnet' | 'mainnet-beta'
export type PayCurrency = 'USDC' | 'SOL' | 'SKR'

/**
 * The assets by contract address, never by ticker; the app refuses a currency with another mint
 * (src/features/pay/util/pay-assets.ts). SKR exists only on mainnet.
 */
export const PAY_MINTS: Record<PayCluster, Partial<Record<Exclude<PayCurrency, 'SOL'>, string>>> = {
  devnet: { USDC: '4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU' },
  'mainnet-beta': {
    SKR: 'SKRbvo6Gf7GondiT3BbTfuRDPqLWei4j2Qy2NPGZhW3',
    USDC: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
  },
}

/** Decimals of each asset (both tokens are classic SPL tokens with 6, as their mints say). */
export const PAY_DECIMALS: Record<PayCurrency, number> = { SKR: 6, SOL: 9, USDC: 6 }

/** The mint of `currency` on `cluster`: null for SOL, undefined where the token does not exist. */
export function mintOf(cluster: PayCluster, currency: PayCurrency): string | null | undefined {
  return currency === 'SOL' ? null : PAY_MINTS[cluster][currency]
}

export interface PayRequestFields {
  requestId: string
  cluster: PayCluster
  recipient: string
  amount: string
  currency: PayCurrency
  mint: string | null
  reference: string
  handle: string
  expiresAt?: string
}

const BASE58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'

export function base58(bytes: Uint8Array): string {
  let value = 0n
  for (const byte of bytes) value = (value << 8n) | BigInt(byte)
  let out = ''
  while (value > 0n) {
    out = BASE58[Number(value % 58n)] + out
    value /= 58n
  }
  for (const byte of bytes) {
    if (byte !== 0) break
    out = `1${out}`
  }
  return out
}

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
    ...(request.expiresAt ? [`expires: ${request.expiresAt}`] : []),
  ].join('\n')
}

/** A fresh request: a new id and a new Solana Pay reference, so each payment is found on its own. */
export function newRequest(fields: Omit<PayRequestFields, 'requestId' | 'reference' | 'mint'>): PayRequestFields {
  const mint = mintOf(fields.cluster, fields.currency)
  if (mint === undefined) throw new Error(`${fields.currency} does not exist on ${fields.cluster}`)
  return {
    ...fields,
    mint,
    reference: base58(randomBytes(32)),
    requestId: randomUUID(),
  }
}

/** The `lunko://request/...` link with the recipient wallet's signature over every field. */
export function requestLink(request: PayRequestFields, walletKey: KeyObject): string {
  const proof = base58(sign(null, Buffer.from(proofText(request), 'utf8'), walletKey))
  const query: [string, string][] = [
    ['id', request.requestId],
    ['amount', request.amount],
    ['currency', request.currency],
    ...(request.mint ? ([['mint', request.mint]] as [string, string][]) : []),
    ['reference', request.reference],
    ['handle', request.handle],
    ...(request.expiresAt ? ([['exp', request.expiresAt]] as [string, string][]) : []),
    ['proof', proof],
  ]
  const network = request.cluster === 'mainnet-beta' ? 'solana' : 'solana-devnet'
  return `lunko://request/${network}/${request.recipient}?${query.map(([key, value]) => `${key}=${encodeURIComponent(value)}`).join('&')}`
}

/** The sign-in Edge issues, as it rebuilds the text before it checks the wallet signature (edge/src/siws.ts). */
export interface WalletChallenge {
  domain: string
  statement: string
  uri: string
  version: string
  chainId: string
  nonce: string
  issuedAt: string
  expirationTime: string
}

export function walletSignInText(challenge: WalletChallenge, address: string): string {
  return [
    `${challenge.domain} wants you to sign in with your Solana account:`,
    address,
    '',
    challenge.statement,
    '',
    `URI: ${challenge.uri}`,
    `Version: ${challenge.version}`,
    `Chain ID: ${challenge.chainId}`,
    `Nonce: ${challenge.nonce}`,
    `Issued At: ${challenge.issuedAt}`,
    `Expiration Time: ${challenge.expirationTime}`,
  ].join('\n')
}

/** Base units of a decimal amount, without floating point. */
export function toBaseUnits(amount: string, decimals: number): bigint {
  const [whole = '0', fraction = ''] = amount.split('.')
  return BigInt(whole) * 10n ** BigInt(decimals) + BigInt(fraction.padEnd(decimals, '0').slice(0, decimals) || '0')
}

interface ParsedInstruction {
  program?: string
  parsed?: {
    type?: string
    info?: { destination?: unknown; lamports?: unknown; mint?: unknown; tokenAmount?: { amount?: unknown } }
  }
}

export interface ParsedPayment {
  meta: {
    err: unknown
    postTokenBalances?: { accountIndex: number; owner?: string }[]
  } | null
  transaction: { message: { accountKeys: ({ pubkey: string } | string)[]; instructions: ParsedInstruction[] } }
}

/**
 * Whether a confirmed transaction (jsonParsed) pays `request`: one transfer to Mia's wallet of at
 * least the amount, in the requested asset, carrying the request's reference.
 */
export function paysRequest(found: ParsedPayment, request: PayRequestFields, units: bigint): boolean {
  if (!found.meta || found.meta.err !== null) return false
  const keys = found.transaction.message.accountKeys.map((key) => (typeof key === 'string' ? key : key.pubkey))
  if (!keys.includes(request.reference)) return false
  return found.transaction.message.instructions.some((item) => {
    const info = item.parsed?.info
    if (!info) return false
    if (request.currency === 'SOL') {
      return (
        item.program === 'system' &&
        item.parsed?.type === 'transfer' &&
        info.destination === request.recipient &&
        BigInt(String(info.lamports ?? 0)) >= units
      )
    }
    if (item.program !== 'spl-token' || item.parsed?.type !== 'transferChecked' || info.mint !== request.mint)
      return false
    const index = keys.indexOf(String(info.destination))
    const owner = found.meta?.postTokenBalances?.find((balance) => balance.accountIndex === index)?.owner
    return owner === request.recipient && BigInt(String(info.tokenAmount?.amount ?? 0)) >= units
  })
}
