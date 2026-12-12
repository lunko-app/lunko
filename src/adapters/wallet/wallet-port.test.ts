import { describe, expect, it } from '@jest/globals'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'

import { CompanionMoneyKeyForbiddenError } from '@/core/device-role'

import {
  createRoleEnforcedSignerPort,
  deriveMwaSignerDescriptor,
  LEGACY_SOLANA_TX_MAX_BYTES,
  VERSIONED_V1_SOLANA_TX_MAX_BYTES,
} from './port'

function listSourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((entry) => {
    const full = join(dir, entry)
    if (statSync(full).isDirectory()) return listSourceFiles(full)
    return /\.(ts|tsx)$/.test(entry) ? [full] : []
  })
}

describe('Seam (1) — Single Signing & Wallet Port', () => {
  it('derives versioned SignerDescriptor from runtime wallet capabilities', () => {
    const seedVault = deriveMwaSignerDescriptor({
      features: ['solana:signInWithSolana', 'solana:signMessages', 'solana:signTransactions'],
      supported_transaction_versions: ['legacy', 0, 1],
      supports_sign_and_send_transactions: true,
      walletLabel: 'Seed Vault Wallet',
    })
    expect(seedVault).toEqual({
      algorithm: 'ed25519',
      capabilities: {
        canSignAndSendTransaction: true,
        canSignIn: true,
        canSignMessage: true,
        canSignTransaction: true,
        maxPayloadBytes: VERSIONED_V1_SOLANA_TX_MAX_BYTES,
        supportsVersionedTxV1: true,
      },
      id: 'mwa:seed-vault',
      residence: 'seed-vault',
      version: 1,
    })

    const externalLegacy = deriveMwaSignerDescriptor({
      features: ['solana:signMessages'],
      supported_transaction_versions: ['legacy', 0],
      supports_sign_and_send_transactions: true,
      walletLabel: 'Phantom',
    })
    expect(externalLegacy.residence).toBe('external-mwa')
    expect(externalLegacy.capabilities.supportsVersionedTxV1).toBe(false)
    expect(externalLegacy.capabilities.canSignTransaction).toBe(false)
    expect(externalLegacy.capabilities.maxPayloadBytes).toBe(LEGACY_SOLANA_TX_MAX_BYTES)
  })

  it('executes directly on phone_signer and routes via CompanionSignRequest on companion_no_money_keys', async () => {
    const phoneSigner = createRoleEnforcedSignerPort({
      deviceRole: 'phone_signer',
      onLocalMwaSpend: async (txB64) => `sig:${txB64.slice(0, 6)}`,
    })
    const direct = await phoneSigner.executeTransactionPlan({
      cluster: 'solana:mainnet',
      kind: 'transfer',
      requestId: 'req-phone-1',
      summary: { actionLabel: 'Transfer', amountDisplay: '5 USDC' },
      unsignedTxBase64: 'AQIDBAUGBwg=',
    })
    expect(direct.mode).toBe('signed_and_sent')
    if (direct.mode === 'signed_and_sent') {
      expect(direct.signature).toBe('sig:AQIDBA')
    }

    const dispatched: string[] = []
    const companionSigner = createRoleEnforcedSignerPort({
      deviceRole: 'companion_no_money_keys',
      onLocalMwaSpend: async () => 'should-never-run',
      onSendCompanionRequest: async (req) => {
        dispatched.push(req.requestId)
      },
    })

    await expect(companionSigner.storeSpendKey(new Uint8Array(32))).rejects.toThrow(CompanionMoneyKeyForbiddenError)
    await expect(companionSigner.importSpendKey(new Uint8Array(32))).rejects.toThrow(CompanionMoneyKeyForbiddenError)
    await expect(companionSigner.executeLocalMwaSpend('AQIDBAUGBwg=')).rejects.toThrow(CompanionMoneyKeyForbiddenError)

    const routed = await companionSigner.executeTransactionPlan({
      cluster: 'solana:mainnet',
      kind: 'swap',
      nowMs: 1_797_000_000_000,
      requestId: 'req-comp-99',
      summary: { actionLabel: 'Swap SOL to SKR', amountDisplay: '0.5 SOL' },
      unsignedTxBase64: 'AQIDBAUGBwg=',
    })
    expect(routed.mode).toBe('routed_to_companion')
    expect(dispatched).toEqual(['req-comp-99'])
    if (routed.mode === 'routed_to_companion') {
      expect(routed.companionRequest.v).toBe(1)
      expect(routed.signer.residence).toBe('remote-phone-companion')
    }
  })

  it('enforces zero direct wallet, messaging or native module SDK imports across src/features and src/app', () => {
    const srcRoot = join(__dirname, '..', '..')
    const files = [...listSourceFiles(join(srcRoot, 'features')), ...listSourceFiles(join(srcRoot, 'app'))]
    const forbidden =
      /from\s+['"](?:@wallet-ui\/|@solana-mobile\/|@solana\/web3\.js|@xmtp\/|.*modules\/(?:translate-native|private-rings|invite-native|screen-shield))/

    const violations: string[] = []
    for (const file of files) {
      const content = readFileSync(file, 'utf8')
      if (forbidden.test(content)) {
        violations.push(file)
      }
    }
    expect(violations).toEqual([])
  })
})
