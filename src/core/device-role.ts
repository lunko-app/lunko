import { BUILD_FLAGS, type BuildFlags } from '@/core/build-flags'

// Device role seam (DECISIONS A-20 (2), C-127, C-140):
// - A phone ('phone_signer') holds messaging keys and connects directly to Seed Vault / MWA to sign
//   money transactions.
// - A computer or browser extension ('companion_no_money_keys') holds its own messaging keys for the
//   same account, prepares transfers/swaps/vault requests on a wide screen, and NEVER stores or imports
//   money spend keys. Money actions route to the user's phone over their encrypted self-device channel
//   (or to an external hardware / Vault signer).

export type DeviceRole = 'phone_signer' | 'companion_no_money_keys'

export type MoneyKeyOperation = 'store_spend_key' | 'import_spend_key' | 'local_mwa_spend'

export interface DeviceRolePolicy {
  readonly role: DeviceRole
  readonly canHoldMessagingKeys: true
  readonly canHoldMoneyKeys: boolean
  readonly defaultSignRoute: 'local_wallet' | 'companion_phone_channel'
}

export class CompanionMoneyKeyForbiddenError extends Error {
  readonly code = 'COMPANION_NO_MONEY_KEYS' as const
  readonly role: DeviceRole = 'companion_no_money_keys'
  readonly operation: MoneyKeyOperation

  constructor(operation: MoneyKeyOperation) {
    super(`Device role "companion_no_money_keys" forbids money key operation "${operation}".`)
    this.name = 'CompanionMoneyKeyForbiddenError'
    this.operation = operation
  }
}

/** Resolves the device role from build flags: desktop builds are strictly `companion_no_money_keys`. */
export function resolveDeviceRole(flags: Pick<BuildFlags, 'desktop' | 'flavor'> = BUILD_FLAGS): DeviceRole {
  if (flags.desktop || flags.flavor === 'desktop') {
    return 'companion_no_money_keys'
  }
  return 'phone_signer'
}

/** Policy descriptor for a device role. On `companion_no_money_keys`, `canHoldMoneyKeys` is strictly `false`. */
export function getDeviceRolePolicy(role: DeviceRole = resolveDeviceRole()): DeviceRolePolicy {
  if (role === 'companion_no_money_keys') {
    return Object.freeze({
      canHoldMessagingKeys: true,
      canHoldMoneyKeys: false,
      defaultSignRoute: 'companion_phone_channel',
      role,
    })
  }
  return Object.freeze({
    canHoldMessagingKeys: true,
    canHoldMoneyKeys: true,
    defaultSignRoute: 'local_wallet',
    role,
  })
}

/** Domain guard thrown whenever code attempts to store/import a spend key or invoke local MWA spend on desktop. */
export function assertCanHoldMoneyKeys(role: DeviceRole, operation: MoneyKeyOperation): void {
  const policy = getDeviceRolePolicy(role)
  if (!policy.canHoldMoneyKeys) {
    throw new CompanionMoneyKeyForbiddenError(operation)
  }
}

export type CompanionSignKind = 'transfer' | 'swap' | 'vault_proposal' | 'channel_subscription'
export type CompanionClusterId = 'solana:mainnet' | 'solana:devnet'

export interface CompanionSignSummary {
  readonly actionLabel: string
  readonly amountDisplay: string
  readonly recipientLabel?: string
  readonly networkFeeLamports?: string
}

/**
 * Versioned envelope sent over the user's encrypted self-device channel from a desktop/extension
 * companion (`companion_no_money_keys`) to their phone (`phone_signer`) for wallet confirmation (A-20 (2)).
 */
export interface CompanionSignRequest {
  readonly v: 1
  readonly requestId: string
  readonly kind: CompanionSignKind
  readonly cluster: CompanionClusterId
  readonly unsignedTxBase64: string
  readonly summary: CompanionSignSummary
  readonly createdAt: string
  readonly expiresAt: string
}

const DEFAULT_COMPANION_TTL_MS = 180_000
const VALID_KINDS: readonly CompanionSignKind[] = ['transfer', 'swap', 'vault_proposal', 'channel_subscription']
const VALID_CLUSTERS: readonly CompanionClusterId[] = ['solana:mainnet', 'solana:devnet']

export function createCompanionSignRequest(params: {
  readonly requestId: string
  readonly kind: CompanionSignKind
  readonly cluster: CompanionClusterId
  readonly unsignedTxBase64: string
  readonly summary: CompanionSignSummary
  readonly nowMs?: number
  readonly ttlMs?: number
}): CompanionSignRequest {
  const requestId = params.requestId.trim()
  if (!requestId) {
    throw new Error('CompanionSignRequest requires a non-empty requestId.')
  }
  const unsignedTxBase64 = params.unsignedTxBase64.trim()
  if (!unsignedTxBase64 || !/^[A-Za-z0-9+/]+=*$/.test(unsignedTxBase64)) {
    throw new Error('CompanionSignRequest requires a base64-encoded unsigned transaction.')
  }
  if (!params.summary.actionLabel.trim() || !params.summary.amountDisplay.trim()) {
    throw new Error('CompanionSignRequest summary requires actionLabel and amountDisplay.')
  }
  const nowMs = params.nowMs ?? Date.now()
  const ttlMs = params.ttlMs ?? DEFAULT_COMPANION_TTL_MS
  if (ttlMs <= 0) {
    throw new Error('CompanionSignRequest ttlMs must be positive.')
  }

  return Object.freeze({
    cluster: params.cluster,
    createdAt: new Date(nowMs).toISOString(),
    expiresAt: new Date(nowMs + ttlMs).toISOString(),
    kind: params.kind,
    requestId,
    summary: Object.freeze({ ...params.summary }),
    unsignedTxBase64,
    v: 1,
  })
}

export function isCompanionSignRequestExpired(request: CompanionSignRequest, nowMs: number = Date.now()): boolean {
  const expiresMs = Date.parse(request.expiresAt)
  if (Number.isNaN(expiresMs)) return true
  return nowMs >= expiresMs
}

export function serializeCompanionSignRequest(request: CompanionSignRequest): string {
  return JSON.stringify(request)
}

export function parseCompanionSignRequest(raw: string): CompanionSignRequest {
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    throw new Error('Invalid CompanionSignRequest JSON.')
  }
  if (!parsed || typeof parsed !== 'object') {
    throw new Error('CompanionSignRequest must be an object.')
  }
  const candidate = parsed as Record<string, unknown>
  if (candidate.v !== 1) {
    throw new Error(`Unsupported CompanionSignRequest version: ${String(candidate.v)}.`)
  }
  if (typeof candidate.requestId !== 'string' || !candidate.requestId.trim()) {
    throw new Error('CompanionSignRequest is missing requestId.')
  }
  if (typeof candidate.kind !== 'string' || !(VALID_KINDS as readonly string[]).includes(candidate.kind)) {
    throw new Error(`Invalid CompanionSignRequest kind: ${String(candidate.kind)}.`)
  }
  if (typeof candidate.cluster !== 'string' || !(VALID_CLUSTERS as readonly string[]).includes(candidate.cluster)) {
    throw new Error(`Invalid CompanionSignRequest cluster: ${String(candidate.cluster)}.`)
  }
  if (
    typeof candidate.unsignedTxBase64 !== 'string' ||
    !candidate.unsignedTxBase64.trim() ||
    !/^[A-Za-z0-9+/]+=*$/.test(candidate.unsignedTxBase64)
  ) {
    throw new Error('CompanionSignRequest has an invalid unsignedTxBase64.')
  }
  if (typeof candidate.createdAt !== 'string' || Number.isNaN(Date.parse(candidate.createdAt))) {
    throw new Error('CompanionSignRequest has an invalid createdAt timestamp.')
  }
  if (typeof candidate.expiresAt !== 'string' || Number.isNaN(Date.parse(candidate.expiresAt))) {
    throw new Error('CompanionSignRequest has an invalid expiresAt timestamp.')
  }
  const summary = candidate.summary as Record<string, unknown> | undefined
  if (
    !summary ||
    typeof summary !== 'object' ||
    typeof summary.actionLabel !== 'string' ||
    !summary.actionLabel.trim() ||
    typeof summary.amountDisplay !== 'string' ||
    !summary.amountDisplay.trim()
  ) {
    throw new Error('CompanionSignRequest has an invalid summary.')
  }
  if (summary.recipientLabel !== undefined && typeof summary.recipientLabel !== 'string') {
    throw new Error('CompanionSignRequest summary.recipientLabel must be a string.')
  }
  if (summary.networkFeeLamports !== undefined && typeof summary.networkFeeLamports !== 'string') {
    throw new Error('CompanionSignRequest summary.networkFeeLamports must be a string.')
  }

  return Object.freeze({
    cluster: candidate.cluster as CompanionClusterId,
    createdAt: candidate.createdAt,
    expiresAt: candidate.expiresAt,
    kind: candidate.kind as CompanionSignKind,
    requestId: candidate.requestId,
    summary: Object.freeze({
      actionLabel: summary.actionLabel,
      amountDisplay: summary.amountDisplay,
      ...(summary.networkFeeLamports !== undefined ? { networkFeeLamports: summary.networkFeeLamports } : {}),
      ...(summary.recipientLabel !== undefined ? { recipientLabel: summary.recipientLabel } : {}),
    }),
    unsignedTxBase64: candidate.unsignedTxBase64,
    v: 1,
  })
}

export const CURRENT_DEVICE_ROLE: DeviceRole = resolveDeviceRole(BUILD_FLAGS)
