import { describe, expect, it } from '@jest/globals'
import { address } from '@solana/kit'

import {
  assertNonCustodialPlace,
  createMoneyPlacesRegistry,
  CustodialPlaceForbiddenError,
  type MoneyPlace,
  resolveActiveMoneyPlaces,
  resolveDefaultSpendingPlace,
  routeMoneyAction,
} from './money-places'

const ADDR_EVERYDAY = address('11111111111111111111111111111111')
const ADDR_VAULT = address('SysvarRent111111111111111111111111111111111')
const ADDR_SETTINGS = address('SysvarC1ock11111111111111111111111111111111')
const ADDR_SAVINGS = address('TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA')
const ADDR_EXTERNAL = address('Vote111111111111111111111111111111111111111')

const EVERYDAY_PLACE: MoneyPlace = {
  active: true,
  address: ADDR_EVERYDAY,
  cluster: 'solana:mainnet',
  custody: 'self_non_custodial',
  id: 'place-everyday',
  isDefaultSpend: true,
  keyResidence: 'seed-vault',
  kind: 'everyday',
  label: 'Everyday',
  meta: {
    dailyOneTapLimitBaseUnits: 50_000_000n,
    kind: 'everyday',
  },
  signerAlgorithm: 'ed25519',
}

const VAULT_PLACE: MoneyPlace = {
  active: true,
  address: ADDR_VAULT,
  cluster: 'solana:mainnet',
  custody: 'self_non_custodial',
  id: 'place-vault',
  isDefaultSpend: false,
  keyResidence: 'smart-account-policy',
  kind: 'vault',
  label: 'Vault',
  meta: {
    kind: 'vault',
    settingsAddress: ADDR_SETTINGS,
    threshold: 2,
    timeLockSeconds: 86_400,
    totalMembers: 3,
    variant: 'personal',
  },
  signerAlgorithm: 'ed25519',
}

const FAMILY_SAVINGS_PLACE: MoneyPlace = {
  active: true,
  address: ADDR_SAVINGS,
  cluster: 'solana:mainnet',
  custody: 'self_non_custodial',
  id: 'place-family-goal',
  isDefaultSpend: false,
  keyResidence: 'smart-account-policy',
  kind: 'savings',
  label: 'Summer Trip',
  meta: {
    kind: 'savings',
    requiresMultiApproval: true,
    targetAmountBaseUnits: 1_000_000_000n,
    targetMint: 'SOL',
    variant: 'family_vault',
  },
  signerAlgorithm: 'ed25519',
}

const EXTERNAL_DEVNET_PLACE: MoneyPlace = {
  active: true,
  address: ADDR_EXTERNAL,
  cluster: 'solana:devnet',
  custody: 'self_non_custodial',
  id: 'place-external-devnet',
  isDefaultSpend: true,
  keyResidence: 'external-mwa',
  kind: 'external',
  label: 'Seeker Wallet',
  meta: {
    certifiedSeeker: true,
    kind: 'external',
    providerLabel: 'Seed Vault Wallet',
  },
  signerAlgorithm: 'ed25519',
}

describe('Seam (2) — Money Places model & routing', () => {
  it('resolves active places per cluster and never picks Vault as a silent 1-tap default', () => {
    const registry = createMoneyPlacesRegistry([
      VAULT_PLACE,
      EVERYDAY_PLACE,
      FAMILY_SAVINGS_PLACE,
      EXTERNAL_DEVNET_PLACE,
    ])

    expect(resolveActiveMoneyPlaces(registry, 'solana:mainnet').map((p) => p.id)).toEqual([
      'place-vault',
      'place-everyday',
      'place-family-goal',
    ])
    expect(resolveDefaultSpendingPlace(registry, 'solana:mainnet')?.id).toBe('place-everyday')
    expect(resolveDefaultSpendingPlace(registry, 'solana:devnet')?.id).toBe('place-external-devnet')

    const vaultOnlyRegistry = createMoneyPlacesRegistry([{ ...VAULT_PLACE, isDefaultSpend: true }])
    expect(resolveDefaultSpendingPlace(vaultOnlyRegistry, 'solana:mainnet')).toBeNull()
  })

  it('routes actions across Everyday, Vault, Savings and External according to W-03 / W-12 / W-13', () => {
    expect(routeMoneyAction(EVERYDAY_PLACE, 'verified_request', 10_000_000n)).toEqual({
      oneTapEligible: true,
      placeId: 'place-everyday',
      route: 'direct_signer',
    })
    expect(routeMoneyAction(EVERYDAY_PLACE, 'verified_request', 90_000_000n)).toEqual({
      oneTapEligible: false,
      placeId: 'place-everyday',
      route: 'direct_signer',
    })

    expect(routeMoneyAction(VAULT_PLACE, 'swap')).toEqual({
      placeId: 'place-vault',
      reason: 'no_swap_inside_vault',
      route: 'disallowed',
    })
    expect(routeMoneyAction(VAULT_PLACE, 'top_up_everyday')).toEqual({
      placeId: 'place-vault',
      route: 'vault_spending_limit_sync',
    })
    expect(routeMoneyAction(VAULT_PLACE, 'vault_payout')).toEqual({
      placeId: 'place-vault',
      route: 'vault_multi_approval_proposal',
      threshold: 2,
      timeLockSeconds: 86_400,
      totalMembers: 3,
    })

    expect(routeMoneyAction(FAMILY_SAVINGS_PLACE, 'goal_contribution')).toEqual({
      oneTapEligible: false,
      placeId: 'place-family-goal',
      route: 'direct_signer',
    })
    expect(routeMoneyAction(FAMILY_SAVINGS_PLACE, 'in_chat_payment')).toMatchObject({
      placeId: 'place-family-goal',
      route: 'vault_multi_approval_proposal',
    })
  })

  it('enforces the non-custodial invariant on every MoneyPlace', () => {
    const custodial = {
      ...EVERYDAY_PLACE,
      custody: 'custodial' as unknown as 'self_non_custodial',
    }
    expect(() => assertNonCustodialPlace(custodial)).toThrow(CustodialPlaceForbiddenError)
  })
})
