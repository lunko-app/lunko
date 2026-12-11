import type { Address } from '@solana/kit'

import {
  assertCanHoldMoneyKeys,
  type CompanionClusterId,
  type CompanionSignKind,
  type CompanionSignRequest,
  type CompanionSignSummary,
  createCompanionSignRequest,
  CURRENT_DEVICE_ROLE,
  type DeviceRole,
} from '@/core/device-role'

// Single Signing & Wallet Port (DECISIONS A-02, A-06, A-14, A-20, W-08):
// Screens and features never import wallet SDKs directly. Every signer advertises its algorithm,
// format version (crypto-agility, A-14), where the key lives, and its runtime capabilities.

export type SignerAlgorithm = 'ed25519' | 'ml-dsa-44' | 'secp256k1-passkey' | 'hybrid-ed25519-mldsa44'

export type KeyResidence =
  | 'seed-vault'
  | 'external-mwa'
  | 'hardware-ledger'
  | 'device-keystore'
  | 'remote-phone-companion'
  | 'smart-account-policy'

export interface SignerCapabilities {
  readonly canSignIn: boolean
  readonly canSignMessage: boolean
  readonly canSignAndSendTransaction: boolean
  readonly canSignTransaction: boolean
  readonly supportsVersionedTxV1: boolean
  readonly maxPayloadBytes: number
}

export interface SignerDescriptor {
  readonly id: string
  readonly algorithm: SignerAlgorithm
  /** Versioned signer descriptor format for crypto-agility (A-14). */
  readonly version: number
  readonly residence: KeyResidence
  readonly capabilities: SignerCapabilities
}

export const LEGACY_SOLANA_TX_MAX_BYTES = 1232
export const VERSIONED_V1_SOLANA_TX_MAX_BYTES = 4096

export type SolanaClusterId = `solana:${string}`
export type WalletChainId = SolanaClusterId
export type Base64EncodedAddress = string
export type WalletAccountIcon = `data:image/${'svg+xml' | 'webp' | 'png' | 'gif'};base64,${string}`

export interface SolanaCluster {
  id: SolanaClusterId
  label: string
  url: string
  urlWs?: string
}

export interface AppIdentity {
  name?: string
  uri?: string
  icon?: string
}

export type WalletAccount = Readonly<{
  address: Address
  addressBase64: Base64EncodedAddress
  icon?: WalletAccountIcon
  label?: string
}>

/** Alias kept so existing feature callers move cleanly onto the wallet port without churn. */
export type Account = WalletAccount

export type ExplorerPath = `/address/${string}` | `/block/${string}` | `/tx/${string}`
export type ExplorerProvider = 'orb' | 'solana' | 'solscan'

export interface GetExplorerUrlProps {
  network: { id: SolanaClusterId; url: string }
  path: ExplorerPath
  provider: ExplorerProvider
}

export interface SignInPayload {
  readonly domain?: string
  readonly address?: string
  readonly statement?: string
  readonly uri?: string
  readonly version?: string
  readonly chainId?: string
  readonly nonce?: string
  readonly issuedAt?: string
  readonly expirationTime?: string
  readonly notBefore?: string
  readonly requestId?: string
  readonly resources?: readonly string[]
}

export type SignInOutput = Readonly<{
  account: WalletAccount
  signedMessage: Uint8Array
  signature: Uint8Array
}>

export interface RawMwaCapabilitiesSnapshot {
  readonly features?: readonly string[]
  readonly max_messages_per_request?: number
  readonly max_transactions_per_request?: number
  readonly supported_transaction_versions?: readonly (string | number)[]
  readonly supports_sign_and_send_transactions?: boolean
  readonly walletLabel?: string
}

export interface InspectedWalletCapabilities {
  readonly declared: {
    readonly 'solana:cloneAuthorization': boolean
    readonly 'solana:signAndSendTransaction': boolean
    readonly 'solana:signInWithSolana': boolean
    readonly 'solana:signTransactions': boolean
  }
  readonly descriptor: SignerDescriptor
  readonly features: string[]
  readonly maxMessages: number
  readonly maxTransactions: number
  readonly transactionVersions: string[]
}

/** Derives a clean `SignerDescriptor` from runtime wallet capabilities (A-06 rule 2). */
export function deriveMwaSignerDescriptor(
  snapshot: RawMwaCapabilitiesSnapshot,
  options: { readonly id?: string; readonly residence?: KeyResidence } = {},
): SignerDescriptor {
  const features = snapshot.features ?? []
  const versions = (snapshot.supported_transaction_versions ?? ['legacy', 0]).map(String)
  const supportsVersionedTxV1 = versions.includes('1') || versions.includes('v1')
  const canSignAndSendTransaction =
    Boolean(snapshot.supports_sign_and_send_transactions) ||
    features.includes('solana:signAndSendTransaction') ||
    features.includes('solana:signAndSendTransactions')
  const canSignTransaction = features.includes('solana:signTransactions')
  const canSignMessage = features.includes('solana:signMessages') || features.length === 0
  const canSignIn = features.includes('solana:signInWithSolana') || canSignMessage

  const inferredSeedVault =
    options.residence ??
    (snapshot.walletLabel && /seed\s*vault/i.test(snapshot.walletLabel) ? 'seed-vault' : 'external-mwa')

  return Object.freeze({
    algorithm: 'ed25519',
    capabilities: Object.freeze({
      canSignAndSendTransaction,
      canSignIn,
      canSignMessage,
      canSignTransaction,
      maxPayloadBytes: supportsVersionedTxV1 ? VERSIONED_V1_SOLANA_TX_MAX_BYTES : LEGACY_SOLANA_TX_MAX_BYTES,
      supportsVersionedTxV1,
    }),
    id: options.id ?? `mwa:${inferredSeedVault}`,
    residence: inferredSeedVault,
    version: 1,
  })
}

export function createCompanionSignerDescriptor(): SignerDescriptor {
  return Object.freeze({
    algorithm: 'ed25519',
    capabilities: Object.freeze({
      canSignAndSendTransaction: false,
      canSignIn: false,
      canSignMessage: false,
      canSignTransaction: false,
      maxPayloadBytes: VERSIONED_V1_SOLANA_TX_MAX_BYTES,
      supportsVersionedTxV1: true,
    }),
    id: 'companion:remote-phone',
    residence: 'remote-phone-companion',
    version: 1,
  })
}

export interface SignerTransactionPlan {
  readonly requestId: string
  readonly kind: CompanionSignKind
  readonly cluster: CompanionClusterId
  readonly unsignedTxBase64: string
  readonly summary: CompanionSignSummary
  readonly nowMs?: number
  readonly ttlMs?: number
}

export type SignerExecutionResult =
  | {
      readonly mode: 'signed_and_sent'
      readonly signature: string
      readonly signer: SignerDescriptor
    }
  | {
      readonly mode: 'routed_to_companion'
      readonly companionRequest: CompanionSignRequest
      readonly signer: SignerDescriptor
    }

export interface SignerPort {
  readonly descriptor: SignerDescriptor
  readonly deviceRole: DeviceRole
  getAccount(): WalletAccount | null
  readCapabilities(): Promise<SignerCapabilities>
  storeSpendKey(secretBytes: Uint8Array): Promise<void>
  importSpendKey(secretBytes: Uint8Array): Promise<void>
  executeLocalMwaSpend(unsignedTxBase64: string): Promise<string>
  executeTransactionPlan(plan: SignerTransactionPlan): Promise<SignerExecutionResult>
}

export interface RoleEnforcedSignerOptions {
  readonly deviceRole?: DeviceRole
  readonly descriptor?: SignerDescriptor
  readonly getAccount?: () => WalletAccount | null
  readonly readCapabilities?: () => Promise<SignerCapabilities>
  readonly onLocalMwaSpend?: (unsignedTxBase64: string) => Promise<string>
  readonly onStoreSpendKey?: (secretBytes: Uint8Array) => Promise<void>
  readonly onImportSpendKey?: (secretBytes: Uint8Array) => Promise<void>
  readonly onSendCompanionRequest?: (request: CompanionSignRequest) => Promise<void>
}

/**
 * Builds a `SignerPort` enforcing Device Role invariants (DECISIONS A-20 (2), C-127, C-140):
 * - On `'companion_no_money_keys'`, storing/importing spend keys or invoking local MWA spend throws
 *   `CompanionMoneyKeyForbiddenError`, while `executeTransactionPlan` automatically packages and routes
 *   a `CompanionSignRequest` envelope to the user's phone channel.
 * - On `'phone_signer'`, `executeTransactionPlan` executes directly through the local wallet signer.
 */
export function createRoleEnforcedSignerPort(options: RoleEnforcedSignerOptions = {}): SignerPort {
  const deviceRole = options.deviceRole ?? CURRENT_DEVICE_ROLE
  const descriptor =
    options.descriptor ??
    (deviceRole === 'companion_no_money_keys'
      ? createCompanionSignerDescriptor()
      : deriveMwaSignerDescriptor({ supports_sign_and_send_transactions: true }))

  return {
    descriptor,
    deviceRole,
    getAccount: () => options.getAccount?.() ?? null,
    async readCapabilities() {
      if (options.readCapabilities) return options.readCapabilities()
      return descriptor.capabilities
    },
    async storeSpendKey(secretBytes: Uint8Array) {
      assertCanHoldMoneyKeys(deviceRole, 'store_spend_key')
      if (!options.onStoreSpendKey) {
        throw new Error('Local spend key storage is not enabled in this build (W-01).')
      }
      await options.onStoreSpendKey(secretBytes)
    },
    async importSpendKey(secretBytes: Uint8Array) {
      assertCanHoldMoneyKeys(deviceRole, 'import_spend_key')
      if (!options.onImportSpendKey) {
        throw new Error('Local spend key import is not enabled in this build (W-01).')
      }
      await options.onImportSpendKey(secretBytes)
    },
    async executeLocalMwaSpend(unsignedTxBase64: string) {
      assertCanHoldMoneyKeys(deviceRole, 'local_mwa_spend')
      if (!options.onLocalMwaSpend) {
        throw new Error('No local MWA spend executor configured.')
      }
      return options.onLocalMwaSpend(unsignedTxBase64)
    },
    async executeTransactionPlan(plan: SignerTransactionPlan): Promise<SignerExecutionResult> {
      if (deviceRole === 'companion_no_money_keys') {
        const companionRequest = createCompanionSignRequest({
          cluster: plan.cluster,
          kind: plan.kind,
          nowMs: plan.nowMs,
          requestId: plan.requestId,
          summary: plan.summary,
          ttlMs: plan.ttlMs,
          unsignedTxBase64: plan.unsignedTxBase64,
        })
        await options.onSendCompanionRequest?.(companionRequest)
        return {
          companionRequest,
          mode: 'routed_to_companion',
          signer: createCompanionSignerDescriptor(),
        }
      }

      assertCanHoldMoneyKeys(deviceRole, 'local_mwa_spend')
      if (!options.onLocalMwaSpend) {
        throw new Error('No local MWA spend executor configured.')
      }
      const signature = await options.onLocalMwaSpend(plan.unsignedTxBase64)
      return {
        mode: 'signed_and_sent',
        signature,
        signer: descriptor,
      }
    },
  }
}
