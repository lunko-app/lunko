import type { AccountRole, Address } from '@solana/kit'

// Vault Adapter Port (DECISIONS W-03, W-12, W-13, A-02, A-14; research/18 §0.3, §1, §2.4, §2.5):
// Non-custodial smart-account vault abstraction targeting Squads Smart Account Program first, with
// read/import compatibility metadata for existing Squads v4 multisigs. Never holds private keys:
// every write operation returns an unsigned, inspectable transaction plan for `SignerPort`.

export const MAX_VAULT_TIMELOCK_SECONDS = 90 * 24 * 60 * 60 // 3 months (Squads MAX_TIME_LOCK)
export const DEFAULT_PAYOUT_TIMELOCK_SECONDS = 24 * 60 * 60 // 24 hours (W-13 (2))
export const DEFAULT_BRAKE_TIMELOCK_SECONDS = 7 * 24 * 60 * 60 // 7 days fixed brake (W-13 (2), research/18 §2.5)

export type VaultProgramGeneration = 'smart_account' | 'squads_v4_legacy'

export interface VaultProgramCompatibility {
  readonly generation: VaultProgramGeneration
  readonly programId: Address
  readonly mode: 'read_write' | 'read_import_only'
  readonly supportsPerPolicyThresholds: boolean
  readonly supportsSynchronousZeroTimelockExecution: boolean
  readonly migrationRequiredForFutureSigners: boolean
}

export type VaultMemberPermission = 'initiate' | 'vote' | 'execute'

export type VaultMemberKeyKind = 'ed25519' | 'secp256k1-passkey' | 'pq-verifier-pda'

export interface VaultMember {
  readonly address: Address
  readonly label: string
  readonly keyKind: VaultMemberKeyKind
  readonly permissions: readonly VaultMemberPermission[]
}

export type SpendingLimitPeriod = 'daily' | 'weekly' | 'monthly'

/** Policy allowing one-tap top-up of the user's own "Everyday" wallet within a cap (`timeLockSeconds: 0`). */
export interface SpendingLimitPolicy {
  readonly kind: 'spending_limit'
  readonly id: string
  readonly mint: Address | 'SOL'
  readonly maxAmountBaseUnits: bigint
  readonly period: SpendingLimitPeriod
  /** Non-empty allowlist of recipient addresses (strictly the user's own Everyday address, W-13 (2)). */
  readonly allowedDestinations: readonly [Address, ...Address[]]
  readonly signers: readonly Address[]
  readonly threshold: number
  readonly timeLockSeconds: 0
}

/**
 * Policy for changing settings, including the single-key emergency brake (`extend_timelock_brake`).
 * Per `research/18` §2.5, a single-key brake MUST pin one fixed target delay (`fixedNewTimeLockSeconds`,
 * e.g. 7 days) and NEVER allow an arbitrary value, preventing a compromised key from freezing the vault
 * for 3 months.
 */
export interface SettingsChangePolicy {
  readonly kind: 'settings_change'
  readonly id: string
  readonly action: 'extend_timelock_brake' | 'replace_member' | 'change_threshold'
  readonly fixedNewTimeLockSeconds?: number
  readonly signers: readonly Address[]
  readonly threshold: number
  readonly timeLockSeconds: number
}

/** Policy governing payouts above the Everyday spending limit (`n` of `m` + delay, W-13 (1)–(2)). */
export interface PayoutPolicy {
  readonly kind: 'payout'
  readonly id: string
  readonly signers: readonly Address[]
  readonly threshold: number
  readonly totalMembers: number
  readonly timeLockSeconds: number
}

export type VaultPolicy = SpendingLimitPolicy | SettingsChangePolicy | PayoutPolicy

export interface VaultAccountConfiguration {
  readonly settingsSeed: bigint
  readonly members: readonly VaultMember[]
  /** Strictly `null`: LUNKO never sets itself or any external party as `settings_authority` (`research/18` §1). */
  readonly settingsAuthority: null
  readonly payoutPolicy: PayoutPolicy
  readonly spendingLimitPolicies: readonly SpendingLimitPolicy[]
  readonly settingsChangePolicies: readonly SettingsChangePolicy[]
}

export interface VaultInstructionAccountMeta {
  readonly address: Address
  readonly role: AccountRole
}

export interface VaultInstruction {
  readonly programAddress: Address
  readonly accounts: readonly VaultInstructionAccountMeta[]
  readonly data: Uint8Array
}

export type VaultOperationKind =
  | 'propose_payout'
  | 'approve_proposal'
  | 'extend_delay_brake'
  | 'execute_proposal'
  | 'cancel_proposal'
  | 'top_up_everyday_sync'

export type VaultOnChainProposalStatus = 'draft' | 'active' | 'approved' | 'executing' | 'executed' | 'cancelled'

export interface PreparedVaultTransactionPlan {
  readonly kind: VaultOperationKind
  readonly programId: Address
  readonly settingsAddress: Address
  readonly vaultAddress: Address
  readonly transactionAddress?: Address
  readonly proposalAddress?: Address
  readonly requiredSigner: Address
  readonly instructions: readonly VaultInstruction[]
  /** Worst-case phone-compromise exposure in base units when applicable (`everyday + 2 * dailyLimit`, W-13 (3)). */
  readonly maxPhoneCompromiseExposureBaseUnits?: bigint
}

export interface ProposePayoutInput {
  readonly config: VaultAccountConfiguration
  readonly settingsAddress: Address
  readonly transactionIndex: bigint
  readonly proposer: Address
  readonly recipient: Address
  readonly lamports: bigint
}

export interface ApproveVaultProposalInput {
  readonly config: VaultAccountConfiguration
  readonly settingsAddress: Address
  readonly transactionIndex: bigint
  readonly voter: Address
}

export interface ExtendVaultDelayBrakeInput {
  readonly config: VaultAccountConfiguration
  readonly settingsAddress: Address
  readonly transactionIndex: bigint
  readonly brakePolicyId: string
  readonly caller: Address
  readonly currentTimeLockSeconds: number
}

export interface ExecuteVaultProposalInput {
  readonly config: VaultAccountConfiguration
  readonly settingsAddress: Address
  readonly transactionIndex: bigint
  readonly executor: Address
  readonly recipient: Address
  readonly lamports: bigint
  readonly approvedAtUnixSeconds: number
  readonly nowUnixSeconds: number
}

export interface CancelVaultProposalInput {
  readonly config: VaultAccountConfiguration
  readonly settingsAddress: Address
  readonly transactionIndex: bigint
  readonly voter: Address
  readonly currentStatus: VaultOnChainProposalStatus
  readonly existingCancelVotes: readonly Address[]
}

export interface TopUpEverydaySyncInput {
  readonly config: VaultAccountConfiguration
  readonly settingsAddress: Address
  readonly spendingLimitPolicyId: string
  readonly spendingLimitIndex: number
  readonly signer: Address
  readonly destinationEverydayAddress: Address
  readonly amountBaseUnits: bigint
  readonly currentEverydayBalanceBaseUnits?: bigint
}

export interface VaultPort {
  readonly primaryProgram: VaultProgramCompatibility
  readonly legacyImportProgram: VaultProgramCompatibility
  validateConfiguration(config: VaultAccountConfiguration): void
  deriveVaultAddress(settingsAddress: Address, vaultIndex?: number): Promise<Address>
  deriveSettingsAddress(settingsSeed: bigint): Promise<Address>
  proposePayout(input: ProposePayoutInput): Promise<PreparedVaultTransactionPlan>
  approveProposal(input: ApproveVaultProposalInput): Promise<PreparedVaultTransactionPlan>
  extendDelayBrake(input: ExtendVaultDelayBrakeInput): Promise<PreparedVaultTransactionPlan>
  executeProposal(input: ExecuteVaultProposalInput): Promise<PreparedVaultTransactionPlan>
  cancelProposal(input: CancelVaultProposalInput): Promise<PreparedVaultTransactionPlan>
  topUpEverydaySync(input: TopUpEverydaySyncInput): Promise<PreparedVaultTransactionPlan>
}

/**
 * Worst-case exposure if a phone holding both the Everyday key and one Vault spending-limit key is
 * in someone else's hands: the Everyday balance plus two daily limits, because revoking the limit
 * itself waits for the delay (`research/18` §2.4, DECISIONS W-13 (3)).
 */
export function estimatePhoneCompromiseExposure(everydayBalanceBaseUnits: bigint, dailyLimitBaseUnits: bigint): bigint {
  if (everydayBalanceBaseUnits < 0n || dailyLimitBaseUnits < 0n) {
    throw new Error('Balances and limits cannot be negative.')
  }
  return everydayBalanceBaseUnits + 2n * dailyLimitBaseUnits
}
