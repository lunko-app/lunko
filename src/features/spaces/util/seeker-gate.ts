import type { SpaceAccessPolicy } from '@/adapters/messaging/port'
import type { SeekerIdentity } from '@/features/account/data-access/edge-account'

// Seeker Gate Eligibility (DECISIONS P-11, P-16 (2), H-07; T-227 Gate 4):
// Evaluates whether a person's Edge-verified wallet identity satisfies a Seeker space gate.
// Strict honesty invariant (AGENTS.md / H-07): never fabricates a Seeker badge or `.skr` name.

export type SeekerGateDenialReason = 'wallet_not_linked' | 'missing_sgt' | 'missing_sgt_or_skr'

export interface SeekerGateVerdict {
  readonly requiresSeekerGate: boolean
  readonly eligible: boolean
  /** True ONLY when Lunko Edge verified a Genesis Token (`seeker === true`) on `solana:mainnet`. */
  readonly hasVerifiedSeekerBadge: boolean
  /** Non-null ONLY when Lunko Edge verified a primary `.skr` domain on `solana:mainnet`. */
  readonly verifiedSkr: string | null
  readonly denialReason: SeekerGateDenialReason | null
}

export function isValidVerifiedSkr(skr: string | null | undefined): skr is string {
  return typeof skr === 'string' && /^[a-z0-9][a-z0-9_-]{0,61}\.skr$/i.test(skr.trim())
}

export function evaluateSeekerGate(
  access: SpaceAccessPolicy,
  walletBound: boolean,
  identity: Pick<SeekerIdentity, 'seeker' | 'skr'> | null | undefined,
): SeekerGateVerdict {
  const hasVerifiedSeekerBadge = Boolean(walletBound && identity?.seeker === true)
  const verifiedSkr = walletBound && isValidVerifiedSkr(identity?.skr) ? identity.skr.trim() : null
  const requiresSeekerGate = access === 'seeker_sgt' || access === 'seeker_sgt_or_skr'

  if (!requiresSeekerGate) {
    return Object.freeze({
      denialReason: null,
      eligible: true,
      hasVerifiedSeekerBadge,
      requiresSeekerGate: false,
      verifiedSkr,
    })
  }

  if (!walletBound || !identity) {
    return Object.freeze({
      denialReason: 'wallet_not_linked',
      eligible: false,
      hasVerifiedSeekerBadge: false,
      requiresSeekerGate: true,
      verifiedSkr: null,
    })
  }

  if (access === 'seeker_sgt') {
    return Object.freeze({
      denialReason: hasVerifiedSeekerBadge ? null : 'missing_sgt',
      eligible: hasVerifiedSeekerBadge,
      hasVerifiedSeekerBadge,
      requiresSeekerGate: true,
      verifiedSkr,
    })
  }

  const eligible = hasVerifiedSeekerBadge || verifiedSkr !== null
  return Object.freeze({
    denialReason: eligible ? null : 'missing_sgt_or_skr',
    eligible,
    hasVerifiedSeekerBadge,
    requiresSeekerGate: true,
    verifiedSkr,
  })
}
