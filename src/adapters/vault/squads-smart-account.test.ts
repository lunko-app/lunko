import { describe, expect, it } from '@jest/globals'
import { address } from '@solana/kit'

import {
  createSquadsSmartAccountVaultAdapter,
  DEFAULT_BRAKE_TIMELOCK_SECONDS,
  DEFAULT_PAYOUT_TIMELOCK_SECONDS,
  encodePermissionMask,
  estimatePhoneCompromiseExposure,
  MAX_VAULT_TIMELOCK_SECONDS,
  SQUADS_SMART_ACCOUNT_PROGRAM_ID,
  SQUADS_V4_LEGACY_PROGRAM_ID,
  type VaultAccountConfiguration,
} from './index'

const MEMBER_PHONE = address('11111111111111111111111111111111')
const MEMBER_HARDWARE = address('SysvarRent111111111111111111111111111111111')
const MEMBER_PQ_PDA = address('SysvarC1ock11111111111111111111111111111111')
const EVERYDAY_WALLET = address('TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA')
const EXTERNAL_RECIPIENT = address('Vote111111111111111111111111111111111111111')

function sampleConfig(): VaultAccountConfiguration {
  return {
    members: [
      {
        address: MEMBER_PHONE,
        keyKind: 'ed25519',
        label: 'Seeker phone',
        permissions: ['initiate', 'vote', 'execute'],
      },
      {
        address: MEMBER_HARDWARE,
        keyKind: 'secp256k1-passkey',
        label: 'Desktop passkey',
        permissions: ['initiate', 'vote'],
      },
      {
        address: MEMBER_PQ_PDA,
        keyKind: 'pq-verifier-pda',
        label: 'Backup verifier member',
        permissions: ['vote'],
      },
    ],
    payoutPolicy: {
      id: 'policy-payout-main',
      kind: 'payout',
      signers: [MEMBER_PHONE, MEMBER_HARDWARE, MEMBER_PQ_PDA],
      threshold: 2,
      timeLockSeconds: DEFAULT_PAYOUT_TIMELOCK_SECONDS,
      totalMembers: 3,
    },
    settingsAuthority: null,
    settingsChangePolicies: [
      {
        action: 'extend_timelock_brake',
        fixedNewTimeLockSeconds: DEFAULT_BRAKE_TIMELOCK_SECONDS,
        id: 'policy-brake-7d',
        kind: 'settings_change',
        signers: [MEMBER_PHONE, MEMBER_HARDWARE, MEMBER_PQ_PDA],
        threshold: 1,
        timeLockSeconds: 0,
      },
    ],
    settingsSeed: 42n,
    spendingLimitPolicies: [
      {
        allowedDestinations: [EVERYDAY_WALLET],
        id: 'policy-everyday-daily',
        kind: 'spending_limit',
        maxAmountBaseUnits: 100_000_000n,
        mint: 'SOL',
        period: 'daily',
        signers: [MEMBER_PHONE],
        threshold: 1,
        timeLockSeconds: 0,
      },
    ],
  }
}

describe('Seam (3) — Vault adapter (Squads Smart Account + v4 compatibility)', () => {
  const adapter = createSquadsSmartAccountVaultAdapter()

  it('targets Squads Smart Account first and exposes read/import compatibility for Squads v4', () => {
    expect(adapter.primaryProgram.programId).toBe(SQUADS_SMART_ACCOUNT_PROGRAM_ID)
    expect(adapter.primaryProgram.mode).toBe('read_write')
    expect(adapter.primaryProgram.supportsPerPolicyThresholds).toBe(true)

    expect(adapter.legacyImportProgram.programId).toBe(SQUADS_V4_LEGACY_PROGRAM_ID)
    expect(adapter.legacyImportProgram.mode).toBe('read_import_only')
    expect(adapter.legacyImportProgram.supportsPerPolicyThresholds).toBe(false)

    expect(encodePermissionMask(['initiate', 'vote', 'execute'])).toBe(7)
    expect(encodePermissionMask(['vote'])).toBe(2)
  })

  it('enforces autonomous settingsAuthority === null and fixed-value anti-griefing brake policies', () => {
    const valid = sampleConfig()
    expect(() => adapter.validateConfiguration(valid)).not.toThrow()

    expect(() =>
      adapter.validateConfiguration({
        ...valid,
        settingsAuthority: MEMBER_PHONE as unknown as null,
      }),
    ).toThrow(/settingsAuthority must be null/)

    // Unbounded / missing fixedNewTimeLockSeconds or > 3 months must be rejected (research/18 §2.5)
    expect(() =>
      adapter.validateConfiguration({
        ...valid,
        settingsChangePolicies: [
          {
            action: 'extend_timelock_brake',
            fixedNewTimeLockSeconds: undefined,
            id: 'unbounded-brake',
            kind: 'settings_change',
            signers: [MEMBER_PHONE],
            threshold: 1,
            timeLockSeconds: 0,
          },
        ],
      }),
    ).toThrow(/fixed timelock/)

    expect(() =>
      adapter.validateConfiguration({
        ...valid,
        settingsChangePolicies: [
          {
            action: 'extend_timelock_brake',
            fixedNewTimeLockSeconds: MAX_VAULT_TIMELOCK_SECONDS + 1,
            id: 'grief-brake',
            kind: 'settings_change',
            signers: [MEMBER_PHONE],
            threshold: 1,
            timeLockSeconds: 0,
          },
        ],
      }),
    ).toThrow(/fixed timelock/)
  })

  it('builds unsigned transaction plans across the full proposal, brake, cancel and Everyday top-up lifecycle', async () => {
    const config = sampleConfig()
    const settingsAddress = await adapter.deriveSettingsAddress(config.settingsSeed)
    const vaultAddress = await adapter.deriveVaultAddress(settingsAddress)

    const proposed = await adapter.proposePayout({
      config,
      lamports: 500_000_000n,
      proposer: MEMBER_PHONE,
      recipient: EXTERNAL_RECIPIENT,
      settingsAddress,
      transactionIndex: 1n,
    })
    expect(proposed.kind).toBe('propose_payout')
    expect(proposed.vaultAddress).toBe(vaultAddress)
    expect(proposed.instructions).toHaveLength(3) // createTransaction + createProposal + approveProposal

    const secondVote = await adapter.approveProposal({
      config,
      settingsAddress,
      transactionIndex: 1n,
      voter: MEMBER_PQ_PDA,
    })
    expect(secondVote.kind).toBe('approve_proposal')
    expect(secondVote.requiredSigner).toBe(MEMBER_PQ_PDA)

    const brakePlan = await adapter.extendDelayBrake({
      brakePolicyId: 'policy-brake-7d',
      caller: MEMBER_HARDWARE,
      config,
      currentTimeLockSeconds: DEFAULT_PAYOUT_TIMELOCK_SECONDS,
      settingsAddress,
      transactionIndex: 1n,
    })
    expect(brakePlan.kind).toBe('extend_delay_brake')
    expect(brakePlan.instructions).toHaveLength(1)

    // Executing before timelock elapses fails
    await expect(
      adapter.executeProposal({
        approvedAtUnixSeconds: 1_000_000,
        config,
        executor: MEMBER_PHONE,
        lamports: 500_000_000n,
        nowUnixSeconds: 1_000_000 + 3600,
        recipient: EXTERNAL_RECIPIENT,
        settingsAddress,
        transactionIndex: 1n,
      }),
    ).rejects.toThrow(/timelock has not elapsed/)

    const executePlan = await adapter.executeProposal({
      approvedAtUnixSeconds: 1_000_000,
      config,
      executor: MEMBER_PHONE,
      lamports: 500_000_000n,
      nowUnixSeconds: 1_000_000 + DEFAULT_PAYOUT_TIMELOCK_SECONDS,
      recipient: EXTERNAL_RECIPIENT,
      settingsAddress,
      transactionIndex: 1n,
    })
    expect(executePlan.kind).toBe('execute_proposal')

    // Cancel requires 'approved' proposal state (research/18 §1)
    await expect(
      adapter.cancelProposal({
        config,
        currentStatus: 'active',
        existingCancelVotes: [],
        settingsAddress,
        transactionIndex: 1n,
        voter: MEMBER_PHONE,
      }),
    ).rejects.toThrow(/"approved" proposal/)

    const cancelPlan = await adapter.cancelProposal({
      config,
      currentStatus: 'approved',
      existingCancelVotes: [],
      settingsAddress,
      transactionIndex: 1n,
      voter: MEMBER_PHONE,
    })
    expect(cancelPlan.kind).toBe('cancel_proposal')

    // Synchronous Everyday top-up enforces destination allowlist and limit cap
    await expect(
      adapter.topUpEverydaySync({
        amountBaseUnits: 50_000_000n,
        config,
        destinationEverydayAddress: EXTERNAL_RECIPIENT,
        settingsAddress,
        signer: MEMBER_PHONE,
        spendingLimitIndex: 0,
        spendingLimitPolicyId: 'policy-everyday-daily',
      }),
    ).rejects.toThrow(/Everyday wallet only/)

    const topUpPlan = await adapter.topUpEverydaySync({
      amountBaseUnits: 50_000_000n,
      config,
      currentEverydayBalanceBaseUnits: 25_000_000n,
      destinationEverydayAddress: EVERYDAY_WALLET,
      settingsAddress,
      signer: MEMBER_PHONE,
      spendingLimitIndex: 0,
      spendingLimitPolicyId: 'policy-everyday-daily',
    })
    expect(topUpPlan.kind).toBe('top_up_everyday_sync')
    expect(topUpPlan.maxPhoneCompromiseExposureBaseUnits).toBe(
      estimatePhoneCompromiseExposure(25_000_000n, 100_000_000n),
    )
    expect(topUpPlan.maxPhoneCompromiseExposureBaseUnits).toBe(225_000_000n)
  })
})
