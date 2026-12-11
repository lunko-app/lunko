import { AccountRole, type Address, address, getAddressEncoder, getProgramDerivedAddress } from '@solana/kit'

import {
  DEFAULT_BRAKE_TIMELOCK_SECONDS,
  estimatePhoneCompromiseExposure,
  MAX_VAULT_TIMELOCK_SECONDS,
  type ApproveVaultProposalInput,
  type CancelVaultProposalInput,
  type ExecuteVaultProposalInput,
  type ExtendVaultDelayBrakeInput,
  type PreparedVaultTransactionPlan,
  type ProposePayoutInput,
  type TopUpEverydaySyncInput,
  type VaultAccountConfiguration,
  type VaultInstruction,
  type VaultMember,
  type VaultMemberPermission,
  type VaultPort,
  type VaultProgramCompatibility,
} from './port'

// Squads Smart Account implementation of VaultPort (DECISIONS W-13, research/18 §0.3, §1, §2.5).
// Primary program: Squads Smart Account Program (upgradeable, per-policy thresholds and timelocks).
// Legacy compatibility descriptor: Squads v4 (immutable, read/import only so existing accounts can connect).

export const SQUADS_SMART_ACCOUNT_PROGRAM_ID = address('SMRTzfY6DfH5ik3TKiyLFfXexV8uSG3d2UksSCYdunG')
export const SQUADS_V4_LEGACY_PROGRAM_ID = address('SQDS4ep65T869zMMBKyuUq6aD6EgTu8psMjkvj52pCf')
const SYSTEM_PROGRAM_ID = address('11111111111111111111111111111111')

export const SQUADS_SMART_ACCOUNT_COMPATIBILITY: VaultProgramCompatibility = Object.freeze({
  generation: 'smart_account',
  migrationRequiredForFutureSigners: false,
  mode: 'read_write',
  programId: SQUADS_SMART_ACCOUNT_PROGRAM_ID,
  supportsPerPolicyThresholds: true,
  supportsSynchronousZeroTimelockExecution: true,
})

export const SQUADS_V4_LEGACY_COMPATIBILITY: VaultProgramCompatibility = Object.freeze({
  generation: 'squads_v4_legacy',
  migrationRequiredForFutureSigners: true,
  mode: 'read_import_only',
  programId: SQUADS_V4_LEGACY_PROGRAM_ID,
  supportsPerPolicyThresholds: false,
  supportsSynchronousZeroTimelockExecution: true,
})

export const VaultPermissionBit = {
  Execute: 4,
  Initiate: 1,
  Vote: 2,
} as const

// Anchor 8-byte instruction discriminators: sha256("global:<instruction_name>")[0..8].
export const SMART_ACCOUNT_DISCRIMINATORS = {
  approveProposal: Uint8Array.of(136, 108, 102, 85, 98, 114, 7, 147),
  cancelProposal: Uint8Array.of(106, 74, 128, 146, 19, 65, 39, 23),
  createProposal: Uint8Array.of(132, 116, 68, 174, 216, 160, 198, 22),
  createTransaction: Uint8Array.of(227, 193, 53, 239, 55, 126, 112, 105),
  executeTransaction: Uint8Array.of(231, 173, 49, 91, 235, 24, 68, 19),
  setTimeLockSync: Uint8Array.of(188, 99, 131, 41, 112, 57, 202, 14),
  useSpendingLimit: Uint8Array.of(41, 179, 70, 5, 194, 147, 239, 158),
} as const

const utf8 = (value: string): Uint8Array => new TextEncoder().encode(value)
const addressEncoder = getAddressEncoder()
const encodePubkey = (value: Address): Uint8Array => new Uint8Array(addressEncoder.encode(value))

function u8(value: number): Uint8Array {
  return Uint8Array.of(value & 0xff)
}

function u16(value: number): Uint8Array {
  const out = new Uint8Array(2)
  new DataView(out.buffer).setUint16(0, value, true)
  return out
}

function u32(value: number): Uint8Array {
  const out = new Uint8Array(4)
  new DataView(out.buffer).setUint32(0, value, true)
  return out
}

function u64(value: bigint): Uint8Array {
  const out = new Uint8Array(8)
  new DataView(out.buffer).setBigUint64(0, value, true)
  return out
}

function u128(value: bigint): Uint8Array {
  const out = new Uint8Array(16)
  const view = new DataView(out.buffer)
  view.setBigUint64(0, value & 0xffffffffffffffffn, true)
  view.setBigUint64(8, value >> 64n, true)
  return out
}

function concatBytes(...chunks: readonly Uint8Array[]): Uint8Array {
  const total = chunks.reduce((sum, chunk) => sum + chunk.length, 0)
  const out = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    out.set(chunk, offset)
    offset += chunk.length
  }
  return out
}

function lengthPrefixedBytes(payload: Uint8Array): Uint8Array {
  return concatBytes(u32(payload.length), payload)
}

export function encodePermissionMask(permissions: readonly VaultMemberPermission[]): number {
  let mask = 0
  for (const permission of permissions) {
    if (permission === 'initiate') mask |= VaultPermissionBit.Initiate
    else if (permission === 'vote') mask |= VaultPermissionBit.Vote
    else if (permission === 'execute') mask |= VaultPermissionBit.Execute
  }
  return mask
}

const SMART_ACCOUNT_PREFIX = utf8('smart_account')

async function deriveSmartAccountPda(seeds: readonly Uint8Array[]): Promise<Address> {
  const [derived] = await getProgramDerivedAddress({
    programAddress: SQUADS_SMART_ACCOUNT_PROGRAM_ID,
    seeds: [...seeds],
  })
  return derived
}

export const deriveProgramConfigPda = () => deriveSmartAccountPda([SMART_ACCOUNT_PREFIX, utf8('program_config')])
export const deriveSettingsPda = (seed: bigint) =>
  deriveSmartAccountPda([SMART_ACCOUNT_PREFIX, utf8('settings'), u128(seed)])
export const deriveVaultPda = (settings: Address, vaultIndex = 0) =>
  deriveSmartAccountPda([SMART_ACCOUNT_PREFIX, encodePubkey(settings), utf8('smart_account'), u8(vaultIndex)])
export const deriveTransactionPda = (settings: Address, index: bigint) =>
  deriveSmartAccountPda([SMART_ACCOUNT_PREFIX, encodePubkey(settings), utf8('transaction'), u64(index)])
export const deriveProposalPda = (settings: Address, index: bigint) =>
  deriveSmartAccountPda([
    SMART_ACCOUNT_PREFIX,
    encodePubkey(settings),
    utf8('transaction'),
    u64(index),
    utf8('proposal'),
  ])
export const deriveSpendingLimitPda = (settings: Address, index: number) =>
  deriveSmartAccountPda([SMART_ACCOUNT_PREFIX, encodePubkey(settings), utf8('spending_limit'), u8(index)])

function buildSystemTransferInstruction(fromVault: Address, toRecipient: Address, lamports: bigint): VaultInstruction {
  return {
    accounts: [
      { address: fromVault, role: AccountRole.WRITABLE_SIGNER },
      { address: toRecipient, role: AccountRole.WRITABLE },
    ],
    data: concatBytes(u32(2), u64(lamports)),
    programAddress: SYSTEM_PROGRAM_ID,
  }
}

function compileVaultInnerMessage(
  vaultAddress: Address,
  instructions: readonly VaultInstruction[],
): {
  readonly messageBytes: Uint8Array
  readonly trailingAccounts: readonly VaultInstruction['accounts'][number][]
} {
  const writable: Address[] = []
  const readonly: Address[] = []
  const pushUnique = (target: Address[], candidate: Address) => {
    if (candidate !== vaultAddress && !writable.includes(candidate) && !readonly.includes(candidate)) {
      target.push(candidate)
    }
  }
  for (const ix of instructions) {
    for (const meta of ix.accounts) {
      if (meta.role & 1) pushUnique(writable, meta.address)
    }
  }
  for (const ix of instructions) {
    for (const meta of ix.accounts) {
      if (!(meta.role & 1)) pushUnique(readonly, meta.address)
    }
    pushUnique(readonly, ix.programAddress)
  }

  const keys = [vaultAddress, ...writable, ...readonly]
  const indexOf = (candidate: Address) => keys.indexOf(candidate)

  const messageBytes = concatBytes(
    u8(1), // num_signers (vault PDA)
    u8(1), // num_writable_signers
    u8(writable.length),
    u8(keys.length),
    ...keys.map(encodePubkey),
    u8(instructions.length),
    ...instructions.map((ix) =>
      concatBytes(
        u8(indexOf(ix.programAddress)),
        u8(ix.accounts.length),
        ...ix.accounts.map((meta) => u8(indexOf(meta.address))),
        u16(ix.data.length),
        ix.data,
      ),
    ),
    u8(0), // zero address lookup tables (hardware-clean rule A-06 / W-08)
  )

  const trailingAccounts = [
    { address: vaultAddress, role: AccountRole.WRITABLE },
    ...writable.map((addr) => ({ address: addr, role: AccountRole.WRITABLE })),
    ...readonly.map((addr) => ({ address: addr, role: AccountRole.READONLY })),
  ]

  return { messageBytes, trailingAccounts }
}

function requireMemberWithPermission(
  members: readonly VaultMember[],
  actor: Address,
  permission: VaultMemberPermission,
): VaultMember {
  const member = members.find((item) => item.address === actor)
  if (!member) {
    throw new Error(`Signer "${String(actor)}" is not a member of this Vault.`)
  }
  if (!member.permissions.includes(permission)) {
    throw new Error(`Vault member "${member.label}" lacks "${permission}" permission.`)
  }
  return member
}

export function validateVaultConfiguration(config: VaultAccountConfiguration): void {
  if (config.settingsAuthority !== null) {
    throw new Error('Vault settingsAuthority must be null: LUNKO never holds authority over a user Vault (W-02).')
  }
  if (config.members.length === 0) {
    throw new Error('Vault requires at least one member.')
  }
  const seenMembers = new Set<string>()
  for (const member of config.members) {
    if (seenMembers.has(member.address)) {
      throw new Error(`Duplicate Vault member address "${String(member.address)}".`)
    }
    seenMembers.add(member.address)
    if (member.permissions.length === 0) {
      throw new Error(`Vault member "${member.label}" must hold at least one permission.`)
    }
  }

  const { payoutPolicy } = config
  if (payoutPolicy.totalMembers !== config.members.length) {
    throw new Error('PayoutPolicy.totalMembers must match Vault member count.')
  }
  if (payoutPolicy.threshold < 1 || payoutPolicy.threshold > payoutPolicy.totalMembers) {
    throw new Error('PayoutPolicy.threshold must be between 1 and totalMembers.')
  }
  if (
    !Number.isInteger(payoutPolicy.timeLockSeconds) ||
    payoutPolicy.timeLockSeconds < 0 ||
    payoutPolicy.timeLockSeconds > MAX_VAULT_TIMELOCK_SECONDS
  ) {
    throw new Error(`PayoutPolicy.timeLockSeconds must be an integer between 0 and ${MAX_VAULT_TIMELOCK_SECONDS}.`)
  }

  for (const limit of config.spendingLimitPolicies) {
    if (limit.maxAmountBaseUnits <= 0n) {
      throw new Error(`SpendingLimitPolicy "${limit.id}" maxAmountBaseUnits must be positive.`)
    }
    if (limit.allowedDestinations.length === 0) {
      throw new Error(`SpendingLimitPolicy "${limit.id}" must pin at least one Everyday destination address.`)
    }
    if (limit.timeLockSeconds !== 0) {
      throw new Error(`SpendingLimitPolicy "${limit.id}" requires timeLockSeconds === 0 for synchronous top-up.`)
    }
    if (limit.threshold < 1 || limit.threshold > limit.signers.length) {
      throw new Error(`SpendingLimitPolicy "${limit.id}" has an invalid signer threshold.`)
    }
  }

  for (const policy of config.settingsChangePolicies) {
    if (policy.threshold < 1 || policy.threshold > policy.signers.length) {
      throw new Error(`SettingsChangePolicy "${policy.id}" has an invalid signer threshold.`)
    }
    if (policy.action === 'extend_timelock_brake') {
      const target = policy.fixedNewTimeLockSeconds
      if (
        target === undefined ||
        !Number.isInteger(target) ||
        target <= 0 ||
        target > MAX_VAULT_TIMELOCK_SECONDS ||
        target <= payoutPolicy.timeLockSeconds
      ) {
        throw new Error(
          `SettingsChangePolicy "${policy.id}" brake must pin a single fixed timelock above payout timelock and at most ${MAX_VAULT_TIMELOCK_SECONDS}s (research/18 §2.5).`,
        )
      }
    }
  }
}

export function createSquadsSmartAccountVaultAdapter(): VaultPort {
  return {
    legacyImportProgram: SQUADS_V4_LEGACY_COMPATIBILITY,
    primaryProgram: SQUADS_SMART_ACCOUNT_COMPATIBILITY,
    validateConfiguration: validateVaultConfiguration,
    deriveSettingsAddress: (settingsSeed: bigint) => deriveSettingsPda(settingsSeed),
    deriveVaultAddress: (settingsAddress: Address, vaultIndex = 0) => deriveVaultPda(settingsAddress, vaultIndex),

    async proposePayout(input: ProposePayoutInput): Promise<PreparedVaultTransactionPlan> {
      validateVaultConfiguration(input.config)
      if (input.lamports <= 0n) {
        throw new Error('Payout amount must be positive.')
      }
      if (input.transactionIndex < 1n) {
        throw new Error('Vault transactionIndex must be >= 1.')
      }
      const proposerMember = requireMemberWithPermission(input.config.members, input.proposer, 'initiate')
      const vaultAddress = await deriveVaultPda(input.settingsAddress)
      const transactionAddress = await deriveTransactionPda(input.settingsAddress, input.transactionIndex)
      const proposalAddress = await deriveProposalPda(input.settingsAddress, input.transactionIndex)

      const transferIx = buildSystemTransferInstruction(vaultAddress, input.recipient, input.lamports)
      const { messageBytes } = compileVaultInnerMessage(vaultAddress, [transferIx])

      const createTransactionIx: VaultInstruction = {
        accounts: [
          { address: input.settingsAddress, role: AccountRole.WRITABLE },
          { address: transactionAddress, role: AccountRole.WRITABLE },
          { address: input.proposer, role: AccountRole.READONLY_SIGNER },
          { address: input.proposer, role: AccountRole.WRITABLE_SIGNER },
          { address: SYSTEM_PROGRAM_ID, role: AccountRole.READONLY },
          { address: SQUADS_SMART_ACCOUNT_PROGRAM_ID, role: AccountRole.READONLY },
        ],
        data: concatBytes(
          SMART_ACCOUNT_DISCRIMINATORS.createTransaction,
          u8(0), // account_index
          u8(0), // transaction_bump placeholder
          u8(0), // ephemeral_signers
          lengthPrefixedBytes(messageBytes),
          u8(0), // Option::None memo (no Memo on chain, W-08)
        ),
        programAddress: SQUADS_SMART_ACCOUNT_PROGRAM_ID,
      }

      const createProposalIx: VaultInstruction = {
        accounts: [
          { address: input.settingsAddress, role: AccountRole.READONLY },
          { address: proposalAddress, role: AccountRole.WRITABLE },
          { address: input.proposer, role: AccountRole.READONLY_SIGNER },
          { address: input.proposer, role: AccountRole.WRITABLE_SIGNER },
          { address: SYSTEM_PROGRAM_ID, role: AccountRole.READONLY },
          { address: SQUADS_SMART_ACCOUNT_PROGRAM_ID, role: AccountRole.READONLY },
        ],
        data: concatBytes(SMART_ACCOUNT_DISCRIMINATORS.createProposal, u64(input.transactionIndex), u8(0)),
        programAddress: SQUADS_SMART_ACCOUNT_PROGRAM_ID,
      }

      const instructions: VaultInstruction[] = [createTransactionIx, createProposalIx]
      if (proposerMember.permissions.includes('vote')) {
        instructions.push({
          accounts: [
            { address: input.settingsAddress, role: AccountRole.READONLY },
            { address: input.proposer, role: AccountRole.WRITABLE_SIGNER },
            { address: proposalAddress, role: AccountRole.WRITABLE },
            { address: SYSTEM_PROGRAM_ID, role: AccountRole.READONLY },
            { address: SQUADS_SMART_ACCOUNT_PROGRAM_ID, role: AccountRole.READONLY },
          ],
          data: concatBytes(SMART_ACCOUNT_DISCRIMINATORS.approveProposal, u8(0)),
          programAddress: SQUADS_SMART_ACCOUNT_PROGRAM_ID,
        })
      }

      return Object.freeze({
        instructions: Object.freeze(instructions),
        kind: 'propose_payout',
        programId: SQUADS_SMART_ACCOUNT_PROGRAM_ID,
        proposalAddress,
        requiredSigner: input.proposer,
        settingsAddress: input.settingsAddress,
        transactionAddress,
        vaultAddress,
      })
    },

    async approveProposal(input: ApproveVaultProposalInput): Promise<PreparedVaultTransactionPlan> {
      validateVaultConfiguration(input.config)
      requireMemberWithPermission(input.config.members, input.voter, 'vote')
      const vaultAddress = await deriveVaultPda(input.settingsAddress)
      const transactionAddress = await deriveTransactionPda(input.settingsAddress, input.transactionIndex)
      const proposalAddress = await deriveProposalPda(input.settingsAddress, input.transactionIndex)

      const approveIx: VaultInstruction = {
        accounts: [
          { address: input.settingsAddress, role: AccountRole.READONLY },
          { address: input.voter, role: AccountRole.WRITABLE_SIGNER },
          { address: proposalAddress, role: AccountRole.WRITABLE },
          { address: SYSTEM_PROGRAM_ID, role: AccountRole.READONLY },
          { address: SQUADS_SMART_ACCOUNT_PROGRAM_ID, role: AccountRole.READONLY },
        ],
        data: concatBytes(SMART_ACCOUNT_DISCRIMINATORS.approveProposal, u8(0)),
        programAddress: SQUADS_SMART_ACCOUNT_PROGRAM_ID,
      }

      return Object.freeze({
        instructions: Object.freeze([approveIx]),
        kind: 'approve_proposal',
        programId: SQUADS_SMART_ACCOUNT_PROGRAM_ID,
        proposalAddress,
        requiredSigner: input.voter,
        settingsAddress: input.settingsAddress,
        transactionAddress,
        vaultAddress,
      })
    },

    async extendDelayBrake(input: ExtendVaultDelayBrakeInput): Promise<PreparedVaultTransactionPlan> {
      validateVaultConfiguration(input.config)
      const policy = input.config.settingsChangePolicies.find(
        (item) => item.id === input.brakePolicyId && item.action === 'extend_timelock_brake',
      )
      if (!policy) {
        throw new Error(`No extend_timelock_brake policy found with id "${input.brakePolicyId}".`)
      }
      if (!policy.signers.includes(input.caller)) {
        throw new Error(`Caller "${String(input.caller)}" is not authorized on brake policy "${policy.id}".`)
      }
      const fixedTarget = policy.fixedNewTimeLockSeconds ?? DEFAULT_BRAKE_TIMELOCK_SECONDS
      if (fixedTarget <= input.currentTimeLockSeconds) {
        throw new Error('Fixed brake timelock must strictly stretch the current Vault delay (research/18 §1, §2.5).')
      }

      const vaultAddress = await deriveVaultPda(input.settingsAddress)
      const proposalAddress = await deriveProposalPda(input.settingsAddress, input.transactionIndex)

      const setBrakeIx: VaultInstruction = {
        accounts: [
          { address: input.settingsAddress, role: AccountRole.WRITABLE },
          { address: input.caller, role: AccountRole.READONLY_SIGNER },
          { address: SQUADS_SMART_ACCOUNT_PROGRAM_ID, role: AccountRole.READONLY },
        ],
        data: concatBytes(SMART_ACCOUNT_DISCRIMINATORS.setTimeLockSync, u32(fixedTarget)),
        programAddress: SQUADS_SMART_ACCOUNT_PROGRAM_ID,
      }

      return Object.freeze({
        instructions: Object.freeze([setBrakeIx]),
        kind: 'extend_delay_brake',
        programId: SQUADS_SMART_ACCOUNT_PROGRAM_ID,
        proposalAddress,
        requiredSigner: input.caller,
        settingsAddress: input.settingsAddress,
        vaultAddress,
      })
    },

    async executeProposal(input: ExecuteVaultProposalInput): Promise<PreparedVaultTransactionPlan> {
      validateVaultConfiguration(input.config)
      requireMemberWithPermission(input.config.members, input.executor, 'execute')
      const requiredUnlockAt = input.approvedAtUnixSeconds + input.config.payoutPolicy.timeLockSeconds
      if (input.nowUnixSeconds < requiredUnlockAt) {
        throw new Error(
          `Proposal timelock has not elapsed yet (${requiredUnlockAt - input.nowUnixSeconds}s remaining).`,
        )
      }

      const vaultAddress = await deriveVaultPda(input.settingsAddress)
      const transactionAddress = await deriveTransactionPda(input.settingsAddress, input.transactionIndex)
      const proposalAddress = await deriveProposalPda(input.settingsAddress, input.transactionIndex)
      const transferIx = buildSystemTransferInstruction(vaultAddress, input.recipient, input.lamports)
      const { trailingAccounts } = compileVaultInnerMessage(vaultAddress, [transferIx])

      const executeIx: VaultInstruction = {
        accounts: [
          { address: input.settingsAddress, role: AccountRole.WRITABLE },
          { address: proposalAddress, role: AccountRole.WRITABLE },
          { address: transactionAddress, role: AccountRole.READONLY },
          { address: input.executor, role: AccountRole.READONLY_SIGNER },
          { address: SQUADS_SMART_ACCOUNT_PROGRAM_ID, role: AccountRole.READONLY },
          ...trailingAccounts,
        ],
        data: SMART_ACCOUNT_DISCRIMINATORS.executeTransaction,
        programAddress: SQUADS_SMART_ACCOUNT_PROGRAM_ID,
      }

      return Object.freeze({
        instructions: Object.freeze([executeIx]),
        kind: 'execute_proposal',
        programId: SQUADS_SMART_ACCOUNT_PROGRAM_ID,
        proposalAddress,
        requiredSigner: input.executor,
        settingsAddress: input.settingsAddress,
        transactionAddress,
        vaultAddress,
      })
    },

    async cancelProposal(input: CancelVaultProposalInput): Promise<PreparedVaultTransactionPlan> {
      validateVaultConfiguration(input.config)
      requireMemberWithPermission(input.config.members, input.voter, 'vote')
      // Squads Smart Account rule (research/18 §1): Cancel works only on an Approved proposal before execution.
      if (input.currentStatus !== 'approved') {
        throw new Error(
          `Squads Smart Account allows cancel votes only on an "approved" proposal (got "${input.currentStatus}").`,
        )
      }
      if (input.existingCancelVotes.includes(input.voter)) {
        throw new Error('Member has already cast a cancel vote on this proposal.')
      }

      const vaultAddress = await deriveVaultPda(input.settingsAddress)
      const transactionAddress = await deriveTransactionPda(input.settingsAddress, input.transactionIndex)
      const proposalAddress = await deriveProposalPda(input.settingsAddress, input.transactionIndex)

      const cancelIx: VaultInstruction = {
        accounts: [
          { address: input.settingsAddress, role: AccountRole.READONLY },
          { address: input.voter, role: AccountRole.WRITABLE_SIGNER },
          { address: proposalAddress, role: AccountRole.WRITABLE },
          { address: SQUADS_SMART_ACCOUNT_PROGRAM_ID, role: AccountRole.READONLY },
        ],
        data: concatBytes(SMART_ACCOUNT_DISCRIMINATORS.cancelProposal, u8(0)),
        programAddress: SQUADS_SMART_ACCOUNT_PROGRAM_ID,
      }

      return Object.freeze({
        instructions: Object.freeze([cancelIx]),
        kind: 'cancel_proposal',
        programId: SQUADS_SMART_ACCOUNT_PROGRAM_ID,
        proposalAddress,
        requiredSigner: input.voter,
        settingsAddress: input.settingsAddress,
        transactionAddress,
        vaultAddress,
      })
    },

    async topUpEverydaySync(input: TopUpEverydaySyncInput): Promise<PreparedVaultTransactionPlan> {
      validateVaultConfiguration(input.config)
      const policy = input.config.spendingLimitPolicies.find((item) => item.id === input.spendingLimitPolicyId)
      if (!policy) {
        throw new Error(`No SpendingLimitPolicy found with id "${input.spendingLimitPolicyId}".`)
      }
      if (!policy.signers.includes(input.signer)) {
        throw new Error(`Signer "${String(input.signer)}" is not permitted on SpendingLimitPolicy "${policy.id}".`)
      }
      if (!policy.allowedDestinations.includes(input.destinationEverydayAddress)) {
        throw new Error('Destination is not in the SpendingLimitPolicy allowlist (Everyday wallet only, W-13 (2)).')
      }
      if (input.amountBaseUnits <= 0n || input.amountBaseUnits > policy.maxAmountBaseUnits) {
        throw new Error(
          `Top-up amount ${String(input.amountBaseUnits)} exceeds SpendingLimitPolicy cap ${String(policy.maxAmountBaseUnits)}.`,
        )
      }

      const vaultAddress = await deriveVaultPda(input.settingsAddress)
      const spendingLimitAddress = await deriveSpendingLimitPda(input.settingsAddress, input.spendingLimitIndex)

      const useLimitIx: VaultInstruction = {
        accounts: [
          { address: input.settingsAddress, role: AccountRole.READONLY },
          { address: input.signer, role: AccountRole.READONLY_SIGNER },
          { address: spendingLimitAddress, role: AccountRole.WRITABLE },
          { address: vaultAddress, role: AccountRole.WRITABLE },
          { address: input.destinationEverydayAddress, role: AccountRole.WRITABLE },
          { address: SYSTEM_PROGRAM_ID, role: AccountRole.READONLY },
          { address: SQUADS_SMART_ACCOUNT_PROGRAM_ID, role: AccountRole.READONLY },
        ],
        data: concatBytes(
          SMART_ACCOUNT_DISCRIMINATORS.useSpendingLimit,
          u64(input.amountBaseUnits),
          u8(0), // decimals for native SOL; SPL mint transfer uses token decimals
          u8(0), // Option::None memo (W-08)
        ),
        programAddress: SQUADS_SMART_ACCOUNT_PROGRAM_ID,
      }

      const exposure =
        input.currentEverydayBalanceBaseUnits !== undefined && policy.period === 'daily'
          ? estimatePhoneCompromiseExposure(input.currentEverydayBalanceBaseUnits, policy.maxAmountBaseUnits)
          : undefined

      return Object.freeze({
        instructions: Object.freeze([useLimitIx]),
        kind: 'top_up_everyday_sync',
        ...(exposure !== undefined ? { maxPhoneCompromiseExposureBaseUnits: exposure } : {}),
        programId: SQUADS_SMART_ACCOUNT_PROGRAM_ID,
        requiredSigner: input.signer,
        settingsAddress: input.settingsAddress,
        vaultAddress,
      })
    },
  }
}
