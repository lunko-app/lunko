import type { Address } from '@solana/kit'

import type { KeyResidence, SignerAlgorithm, SolanaClusterId } from '@/adapters/wallet/port'

// "Money Places" domain model (DECISIONS W-01, W-02, W-03, W-07, W-11, W-12, W-13):
// Replaces the single-wallet assumption with typed non-custodial places where a person's Solana
// funds live: Everyday ("Щоденний"), Vault ("Сейф"), Savings ("Скарбничка") and External wallet.

export const MONEY_PLACE_KINDS = ['everyday', 'vault', 'savings', 'external'] as const
export type MoneyPlaceKind = (typeof MONEY_PLACE_KINDS)[number]

export type VaultVariant = 'personal' | 'family' | 'team'
export type SavingsGoalVariant = 'personal_goal' | 'shared_goal' | 'family_vault' | 'child_vault'

export interface EverydayPlaceMeta {
  readonly kind: 'everyday'
  /** Optional daily one-tap limit in base units (W-03, T-188). */
  readonly dailyOneTapLimitBaseUnits?: bigint
  readonly limitMint?: Address | 'SOL'
}

export interface VaultPlaceMeta {
  readonly kind: 'vault'
  readonly variant: VaultVariant
  readonly settingsAddress: Address
  readonly threshold: number
  readonly totalMembers: number
  readonly timeLockSeconds: number
}

export interface SavingsPlaceMeta {
  readonly kind: 'savings'
  readonly variant: SavingsGoalVariant
  readonly targetMint: Address | 'SOL'
  readonly targetAmountBaseUnits?: bigint
  readonly requiresMultiApproval: boolean
}

export interface ExternalWalletPlaceMeta {
  readonly kind: 'external'
  readonly providerLabel?: string
  readonly certifiedSeeker?: boolean
}

export type MoneyPlaceMeta = EverydayPlaceMeta | VaultPlaceMeta | SavingsPlaceMeta | ExternalWalletPlaceMeta

export interface MoneyPlace {
  readonly id: string
  readonly kind: MoneyPlaceKind
  readonly label: string
  readonly address: Address
  readonly cluster: SolanaClusterId
  readonly active: boolean
  readonly isDefaultSpend: boolean
  /** Hard constraint (CLAUDE.md, W-02): LUNKO never custodies user keys or funds. */
  readonly custody: 'self_non_custodial'
  readonly signerAlgorithm: SignerAlgorithm
  readonly keyResidence: KeyResidence
  readonly meta: MoneyPlaceMeta
}

export class CustodialPlaceForbiddenError extends Error {
  readonly code = 'CUSTODIAL_PLACE_FORBIDDEN' as const

  constructor(placeId: string) {
    super(`MoneyPlace "${placeId}" violates LUNKO non-custodial invariant (W-02).`)
    this.name = 'CustodialPlaceForbiddenError'
  }
}

export function assertNonCustodialPlace(place: MoneyPlace): void {
  if (place.custody !== 'self_non_custodial') {
    throw new CustodialPlaceForbiddenError(place.id)
  }
  if (!place.id.trim() || !place.label.trim() || !String(place.address).trim()) {
    throw new Error(`MoneyPlace "${place.id || '<unnamed>'}" requires id, label and Solana address.`)
  }
  if (place.kind !== place.meta.kind) {
    throw new Error(`MoneyPlace "${place.id}" kind "${place.kind}" does not match meta.kind "${place.meta.kind}".`)
  }
  if (place.meta.kind === 'vault') {
    if (place.meta.threshold < 1 || place.meta.totalMembers < place.meta.threshold || place.meta.timeLockSeconds < 0) {
      throw new Error(`Vault MoneyPlace "${place.id}" has invalid quorum or timelock bounds.`)
    }
  }
}

export type MoneyActionKind =
  'in_chat_payment' | 'verified_request' | 'swap' | 'top_up_everyday' | 'goal_contribution' | 'vault_payout'

export type MoneyExecutionRoute =
  | { readonly route: 'direct_signer'; readonly placeId: string; readonly oneTapEligible: boolean }
  | {
      readonly route: 'vault_multi_approval_proposal'
      readonly placeId: string
      readonly threshold: number
      readonly totalMembers: number
      readonly timeLockSeconds: number
    }
  | { readonly route: 'vault_spending_limit_sync'; readonly placeId: string }
  | {
      readonly route: 'disallowed'
      readonly placeId: string
      readonly reason: 'no_swap_inside_vault' | 'inactive_place'
    }

/**
 * Determines how a money action executes from a given `MoneyPlace` (DECISIONS W-03, W-12, W-13):
 * - `'everyday'` and `'external'` pay in-chat requests and swaps directly via `SignerPort`.
 * - `'vault'` never trades/swaps directly inside the vault in v1 (`W-13 (6)`), tops up `'everyday'`
 *   synchronously within a `SpendingLimitPolicy`, and routes external payouts/requests into a
 *   multi-confirmation proposal card (`n` of `m` + delay).
 * - `'savings'` routes withdrawals according to whether it is a multi-approval family/shared vault
 *   or a personal self-custody goal account.
 */
export function routeMoneyAction(
  place: MoneyPlace,
  action: MoneyActionKind,
  amountBaseUnits?: bigint,
): MoneyExecutionRoute {
  assertNonCustodialPlace(place)
  if (!place.active) {
    return { placeId: place.id, reason: 'inactive_place', route: 'disallowed' }
  }

  switch (place.meta.kind) {
    case 'everyday': {
      const oneTapEligible =
        amountBaseUnits !== undefined &&
        place.meta.dailyOneTapLimitBaseUnits !== undefined &&
        amountBaseUnits > 0n &&
        amountBaseUnits <= place.meta.dailyOneTapLimitBaseUnits
      return { oneTapEligible, placeId: place.id, route: 'direct_signer' }
    }

    case 'external':
      return { oneTapEligible: false, placeId: place.id, route: 'direct_signer' }

    case 'vault': {
      if (action === 'swap') {
        return { placeId: place.id, reason: 'no_swap_inside_vault', route: 'disallowed' }
      }
      if (action === 'top_up_everyday') {
        return { placeId: place.id, route: 'vault_spending_limit_sync' }
      }
      return {
        placeId: place.id,
        route: 'vault_multi_approval_proposal',
        threshold: place.meta.threshold,
        timeLockSeconds: place.meta.timeLockSeconds,
        totalMembers: place.meta.totalMembers,
      }
    }

    case 'savings': {
      if (action === 'swap') {
        return { placeId: place.id, reason: 'no_swap_inside_vault', route: 'disallowed' }
      }
      if (place.meta.requiresMultiApproval && action !== 'goal_contribution') {
        return {
          placeId: place.id,
          route: 'vault_multi_approval_proposal',
          threshold: 2,
          timeLockSeconds: 0,
          totalMembers: 2,
        }
      }
      return { oneTapEligible: false, placeId: place.id, route: 'direct_signer' }
    }
  }
}

export interface MoneyPlacesRegistry {
  readonly places: readonly MoneyPlace[]
}

export function createMoneyPlacesRegistry(places: readonly MoneyPlace[]): MoneyPlacesRegistry {
  const seen = new Set<string>()
  for (const place of places) {
    assertNonCustodialPlace(place)
    if (seen.has(place.id)) {
      throw new Error(`Duplicate MoneyPlace id "${place.id}".`)
    }
    seen.add(place.id)
  }
  return Object.freeze({ places: Object.freeze([...places]) })
}

export function resolveActiveMoneyPlaces(registry: MoneyPlacesRegistry, cluster: SolanaClusterId): MoneyPlace[] {
  return registry.places.filter((place) => place.active && place.cluster === cluster)
}

/**
 * Resolves the default spending place for everyday payments and swaps on `cluster`:
 * 1. An active direct-spend place (`'everyday'` or `'external'`) explicitly marked `isDefaultSpend`.
 * 2. Otherwise the first active `'everyday'` place on `cluster`.
 * 3. Otherwise the first active `'external'` wallet on `cluster`.
 * Never silently selects a `'vault'` as a direct 1-tap spending source (W-13).
 */
export function resolveDefaultSpendingPlace(
  registry: MoneyPlacesRegistry,
  cluster: SolanaClusterId,
): MoneyPlace | null {
  const active = resolveActiveMoneyPlaces(registry, cluster)
  const explicitDirect = active.find(
    (place) => place.isDefaultSpend && (place.kind === 'everyday' || place.kind === 'external'),
  )
  if (explicitDirect) return explicitDirect

  const everyday = active.find((place) => place.kind === 'everyday')
  if (everyday) return everyday

  const external = active.find((place) => place.kind === 'external')
  return external ?? null
}

export function findMoneyPlaceById(registry: MoneyPlacesRegistry, id: string): MoneyPlace | null {
  return registry.places.find((place) => place.id === id) ?? null
}
