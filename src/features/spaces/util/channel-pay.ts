import { address, type Address, type TransactionSigner } from '@solana/kit'

import type { PaidSolanaPayConfig } from '@/adapters/messaging/port'
import { TOKENIZED_STOCKS } from '@/features/market/util/regulated-issuers'
import { fromBaseUnits } from '@/features/pay/util/pay-request'
import { toUnits } from '@/features/swap/util/swap-amount'
import {
  COMPUTE_BUDGET_PROGRAM,
  ASSOCIATED_TOKEN_PROGRAM,
  type PaymentAsset,
  type PaymentInstruction,
  paymentInstructions,
  SYSTEM_PROGRAM,
  TOKEN_2022_PROGRAM,
  TOKEN_PROGRAM,
} from '@/features/pay/util/payment-instructions'

// Paid Closed Channels via Solana Pay:
// - Direct non-custodial payment from subscriber's wallet to `creatorWallet` (zero intermediary vault).
// - Hardware-wallet-readable `TransferChecked` (or System transfer for SOL) carrying a Solana Pay
//   `reference` public key; zero Address Lookup Tables and zero `Memo` instructions.
// - Supports `SKR`, `USDC`, `SOL`, and tokenized stock `NVDAx` (matched by canonical mint, triggering
//   the mandatory claim-on-issuer disclosure).

export const SPACE_PAY_ASSET_CODES = ['SKR', 'USDC', 'SOL', 'NVDAx'] as const
export type SpacePayAssetCode = (typeof SPACE_PAY_ASSET_CODES)[number]

export interface SpacePayAssetSpec {
  readonly code: SpacePayAssetCode
  /** Base58 mint on `solana:mainnet`, or `'SOL'` for native SOL. */
  readonly mint: string
  readonly decimals: number
  readonly tokenProgram: Address | null
  readonly isTokenizedStock: boolean
  /** Default 30-day creator preset in human units. */
  readonly defaultHumanAmount: string
}

export const SKR_MAINNET_MINT = 'SKRbvo6Gf7GondiT3BbTfuRDPqLWei4j2Qy2NPGZhW3'
export const USDC_MAINNET_MINT = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v'
export const NVDAX_MAINNET_MINT = 'Xsc9qvGR1efVDFGLrVsmkzv3qi45LTBjeUKSPmx9qEh'
export const MEMO_V1_PROGRAM = address('Memo1UhkJRfHyvLMcVucJwxXeuD728EqVDDwQDxFMNo')
export const MEMO_V2_PROGRAM = address('MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr')

export const SPACE_PAY_ASSETS: Readonly<Record<SpacePayAssetCode, SpacePayAssetSpec>> = Object.freeze({
  NVDAx: Object.freeze({
    code: 'NVDAx',
    decimals: 8,
    defaultHumanAmount: '0.03',
    isTokenizedStock: TOKENIZED_STOCKS.has(NVDAX_MAINNET_MINT),
    mint: NVDAX_MAINNET_MINT,
    tokenProgram: TOKEN_2022_PROGRAM,
  }),
  SKR: Object.freeze({
    code: 'SKR',
    decimals: 6,
    defaultHumanAmount: '100',
    isTokenizedStock: false,
    mint: SKR_MAINNET_MINT,
    tokenProgram: TOKEN_PROGRAM,
  }),
  SOL: Object.freeze({
    code: 'SOL',
    decimals: 9,
    defaultHumanAmount: '0.04',
    isTokenizedStock: false,
    mint: 'SOL',
    tokenProgram: null,
  }),
  USDC: Object.freeze({
    code: 'USDC',
    decimals: 6,
    defaultHumanAmount: '5',
    isTokenizedStock: false,
    mint: USDC_MAINNET_MINT,
    tokenProgram: TOKEN_PROGRAM,
  }),
})

export function spacePayAssetByMint(mint: string): SpacePayAssetSpec | null {
  if (mint === 'SOL') return SPACE_PAY_ASSETS.SOL
  for (const spec of Object.values(SPACE_PAY_ASSETS)) {
    if (spec.mint === mint) return spec
  }
  return null
}

export function isTokenizedStockPayMint(mint: string): boolean {
  return mint !== 'SOL' && TOKENIZED_STOCKS.has(mint)
}

export const STOCK_SYMBOL_BY_MINT: Readonly<Record<string, string>> = Object.freeze({
  Xs3eBt7uRfJX8QUs4suhyU8p2M6DoUDrJyWBa8LLZsg: 'AMZNx',
  Xs3oZwbHvqis4NYcf4YKWmEia2eC84wSiVrcYcTqpH8: 'SPCX',
  Xs78JED6PFZxWc2wCEPspZW9kL3Se5J7L5TChKgsidH: 'STRCx',
  Xs8S1uUs1zvS2p7iwtsG3b6fkhpvmwz4GYU3gWAmWHZ: 'QQQx',
  XsDoVfqeBukxuZHWhdvWHBhgEHjGNst4MLodqsJHzoB: 'TSLAx',
  XsP7xzNPvEHS1m6qfanPUGjNmdnmsLKEoNAnHjdxxyZ: 'MSTRx',
  Xsa62P5mvPszXL1krVUnU5ar38bBSVcWAB6fmPCo5Zu: 'METAx',
  XsbEhLAtcf6HdfpFZ5XRjfBNDTNs2PadEESRoHkL4qz: 'AAPLx',
  Xsc9qvGR1efVDFGLrVsmkzv3qi45LTBjeUKSPmx9qEh: 'NVDAx',
  XshPgPdXFRWB8tP1j82rebb2Q9rPgGX37RuqzohmArM: 'INTCx',
  XsoCS1TfEyfFhfvj8EtZ528L3CaKBDBRqRapnBbDF2W: 'SPYx',
  XspzcW1PRtgf6Wj92HCiZdjzKCyFekVD8P5Ueh3dRMX: 'MSFTx',
  XsqE9cRRpzxcGKDXj1BJ7Xmg4GRhZoyY1KpmGSxAWT2: 'MCDx',
  XsvNBAYkrDRNhA7wPHQfX3ZUXZyZLdnCQDfHZ56bzpg: 'HOODx',
})

export function formatPaidConfigHumanAmount(config: PaidSolanaPayConfig): {
  readonly amount: string
  readonly code: SpacePayAssetCode | string
  readonly isTokenizedStock: boolean
} {
  const spec = spacePayAssetByMint(config.mint)
  if (!spec) {
    const isStock = isTokenizedStockPayMint(config.mint)
    return {
      amount: isStock ? fromBaseUnits(BigInt(config.amount), 8) : config.amount,
      code: STOCK_SYMBOL_BY_MINT[config.mint] ?? config.mint.slice(0, 4),
      isTokenizedStock: isStock,
    }
  }
  return {
    amount: fromBaseUnits(BigInt(config.amount), spec.decimals),
    code: spec.code,
    isTokenizedStock: spec.isTokenizedStock,
  }
}

/**
 * A channel price as the creator typed it, in the token's smallest units, and the same price written
 * plainly ("0.1"). Reads a comma or a point as the decimal mark and group marks the way the shared
 * amount reader does, with no floating point. Null for anything that is not a positive amount the
 * token can carry (for example more decimals than the token has).
 */
export function readChannelPrice(text: string, decimals: number): { units: bigint; humanAmount: string } | null {
  const units = toUnits(text, decimals)
  if (units === null || units <= 0n) return null
  return { humanAmount: fromBaseUnits(units, decimals), units }
}

/** The decimals of a channel price in this asset, or in the custom stock mint when there is one. */
export function channelPriceDecimals(
  assetCode: SpacePayAssetCode,
  customMint?: string | null,
  customDecimals?: number,
): number {
  const spec = SPACE_PAY_ASSETS[assetCode]
  const mint = customMint?.trim() || spec.mint
  return customMint?.trim() ? (customDecimals ?? (isTokenizedStockPayMint(mint) ? 8 : spec.decimals)) : spec.decimals
}

export function makePaidSolanaPayConfig(params: {
  readonly assetCode: SpacePayAssetCode
  readonly customMint?: string | null
  readonly customDecimals?: number
  readonly humanAmount: string
  readonly creatorWallet: string
  readonly periodDays: number | null
}): PaidSolanaPayConfig {
  const spec = SPACE_PAY_ASSETS[params.assetCode]
  const mint = params.customMint?.trim() || spec.mint
  const decimals = channelPriceDecimals(params.assetCode, params.customMint, params.customDecimals)
  const price = readChannelPrice(params.humanAmount, decimals)
  if (price === null) {
    throw new Error(`Invalid subscription price "${params.humanAmount}" for ${mint}.`)
  }
  return Object.freeze({
    amount: price.units.toString(),
    creatorWallet: params.creatorWallet,
    graceHours: 48,
    mint,
    periodDays: params.periodDays,
  })
}

export function toChannelPaymentAsset(spec: SpacePayAssetSpec, resolvedProgram?: Address): PaymentAsset {
  if (spec.code === 'SOL' || spec.tokenProgram === null) {
    return { kind: 'sol' }
  }
  return {
    decimals: spec.decimals,
    kind: 'token',
    mint: address(spec.mint),
    tokenProgram: resolvedProgram ?? spec.tokenProgram,
  }
}

/**
 * Builds hardware-wallet-safe instructions for a paid channel subscription:
 * - Pays `config.creatorWallet` directly (non-custodial).
 * - Uses `TransferChecked` for SPL / Token-2022 tokens or `SystemProgram.Transfer` for SOL.
 * - Attaches the Solana Pay `reference` key as a read-only account on the transfer instruction.
 * - Never includes `Memo` instructions or Address Lookup Tables.
 */
export async function buildChannelSubscriptionInstructions(params: {
  readonly config: PaidSolanaPayConfig
  readonly payer: TransactionSigner
  readonly reference: Address
  readonly resolvedDecimals?: number
  readonly resolvedTokenProgram?: Address
}): Promise<PaymentInstruction[]> {
  const { config, payer, reference, resolvedDecimals, resolvedTokenProgram } = params
  const amount = BigInt(config.amount)
  if (amount <= 0n) throw new Error('Channel subscription amount must be positive.')

  const known = spacePayAssetByMint(config.mint)
  const isStock = isTokenizedStockPayMint(config.mint)
  const asset: PaymentAsset =
    config.mint === 'SOL'
      ? { kind: 'sol' }
      : {
          decimals: resolvedDecimals ?? known?.decimals ?? (isStock ? 8 : 6),
          kind: 'token',
          mint: address(config.mint),
          tokenProgram: resolvedTokenProgram ?? known?.tokenProgram ?? (isStock ? TOKEN_2022_PROGRAM : TOKEN_PROGRAM),
        }

  const instructions = await paymentInstructions({
    amount,
    asset,
    payer,
    recipient: address(config.creatorWallet),
    references: [reference],
  })

  assertHardwareWalletSafeChannelPayment(instructions)
  return instructions
}

const ALLOWED_PAYMENT_PROGRAMS = new Set<string>([
  COMPUTE_BUDGET_PROGRAM,
  SYSTEM_PROGRAM,
  ASSOCIATED_TOKEN_PROGRAM,
  TOKEN_PROGRAM,
  TOKEN_2022_PROGRAM,
])

export function assertHardwareWalletSafeChannelPayment(instructions: readonly PaymentInstruction[]): void {
  for (const ix of instructions) {
    if (ix.programAddress === MEMO_V1_PROGRAM || ix.programAddress === MEMO_V2_PROGRAM) {
      throw new Error('Channel Solana Pay transactions must never include Memo instructions.')
    }
    if (!ALLOWED_PAYMENT_PROGRAMS.has(ix.programAddress)) {
      throw new Error(`Unexpected program "${ix.programAddress}" in hardware-wallet-safe payment.`)
    }
  }
}

// ---------------------------------------------------------------- subscription lifecycle

export const RENEWAL_REMINDER_WINDOW_MS = 3 * 24 * 60 * 60 * 1_000
const DAY_MS = 24 * 60 * 60 * 1_000

export interface ChannelSubscriptionRecord {
  readonly conversationId: string
  readonly assetCode: SpacePayAssetCode
  readonly humanAmount: string
  readonly paidAtMs: number
  /** `null` when `periodDays === null` (lifetime / one-time entry). */
  readonly expiresAtMs: number | null
  readonly reference: string
  readonly signature: string
}

export type ChannelSubscriptionPhase = 'unsubscribed' | 'active' | 'expiring_soon' | 'expired'

export interface EvaluatedChannelSubscription {
  readonly phase: ChannelSubscriptionPhase
  readonly canReadCachedHistory: boolean
  readonly canReceiveNewPosts: boolean
  readonly showOneTapRenewal: boolean
  readonly expiresAtMs: number | null
}

export function computeSubscriptionExpiryMs(
  paidAtMs: number,
  periodDays: number | null,
  previousExpiresAtMs: number | null = null,
): number | null {
  if (periodDays === null) return null
  const anchor = previousExpiresAtMs !== null && previousExpiresAtMs > paidAtMs ? previousExpiresAtMs : paidAtMs
  return anchor + periodDays * DAY_MS
}

export function evaluateSubscriptionState(
  record: ChannelSubscriptionRecord | null | undefined,
  nowMs: number,
): EvaluatedChannelSubscription {
  if (!record) {
    return Object.freeze({
      canReadCachedHistory: false,
      canReceiveNewPosts: false,
      expiresAtMs: null,
      phase: 'unsubscribed',
      showOneTapRenewal: false,
    })
  }
  if (record.expiresAtMs === null) {
    return Object.freeze({
      canReadCachedHistory: true,
      canReceiveNewPosts: true,
      expiresAtMs: null,
      phase: 'active',
      showOneTapRenewal: false,
    })
  }
  const remainingMs = record.expiresAtMs - nowMs
  if (remainingMs <= 0) {
    // Expired: new encrypted posts stop arriving, everything already read stays on the phone.
    return Object.freeze({
      canReadCachedHistory: true,
      canReceiveNewPosts: false,
      expiresAtMs: record.expiresAtMs,
      phase: 'expired',
      showOneTapRenewal: true,
    })
  }
  const expiringSoon = remainingMs <= RENEWAL_REMINDER_WINDOW_MS
  return Object.freeze({
    canReadCachedHistory: true,
    canReceiveNewPosts: true,
    expiresAtMs: record.expiresAtMs,
    phase: expiringSoon ? 'expiring_soon' : 'active',
    showOneTapRenewal: expiringSoon,
  })
}

export function formatDayMonth(timestampMs: number): string {
  const date = new Date(timestampMs)
  const day = String(date.getDate()).padStart(2, '0')
  const month = String(date.getMonth() + 1).padStart(2, '0')
  return `${day}.${month}`
}

export type ChannelConfirmationWaitVerdict = 'confirmed' | 'failed' | 'timeout'
export type ChannelPaymentFinalVerdict = 'confirmed' | 'failed' | 'expired' | 'waiting'

/**
 * Ensures a channel subscription is recorded ONLY after on-chain confirmation. When the initial poll times out, the
 * caller settles the signature against
 * `lastValidBlockHeight` and never treats `'timeout'` or `'waiting'` as `'confirmed'`.
 */
export async function resolveChannelPaymentVerdict(
  waitVerdict: ChannelConfirmationWaitVerdict,
  settleOnTimeout: () => Promise<ChannelPaymentFinalVerdict>,
): Promise<ChannelPaymentFinalVerdict> {
  if (waitVerdict === 'confirmed') return 'confirmed'
  if (waitVerdict === 'failed') return 'failed'
  return settleOnTimeout()
}
