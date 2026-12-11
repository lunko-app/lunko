// Shared Multi-Confirmation Request state machine (DECISIONS W-03, W-12, W-13, T-199 seam 4):
// One deterministic lifecycle for Vault ("Сейф"), Family ("Сімейний сейф") and Team ("Команда"):
//   'requested' -> 'collecting' (n of m) -> 'timelock' (delay countdown) -> 'ready' -> 'executed' | 'cancelled'

const MAX_TIMELOCK_SECONDS = 90 * 24 * 60 * 60 // 90 days (Squads MAX_TIME_LOCK)

export const MULTI_APPROVAL_SCOPES = ['vault', 'family', 'team'] as const
export type MultiApprovalScope = (typeof MULTI_APPROVAL_SCOPES)[number]

export const MULTI_APPROVAL_STAGES = ['requested', 'collecting', 'timelock', 'ready', 'executed', 'cancelled'] as const
export type MultiApprovalStage = (typeof MULTI_APPROVAL_STAGES)[number]

export interface MultiApprovalState {
  readonly id: string
  readonly scope: MultiApprovalScope
  readonly stage: MultiApprovalStage
  readonly eligibleApproverIds: readonly string[]
  readonly approvedByIds: readonly string[]
  readonly cancelledByIds: readonly string[]
  readonly threshold: number
  readonly cancelThreshold: number
  readonly timeLockSeconds: number
  readonly createdAtMs: number
  readonly quorumReachedAtMs: number | null
  readonly executableAtMs: number | null
  readonly executedAtMs: number | null
  readonly cancelledAtMs: number | null
}

export interface CreateMultiApprovalInput {
  readonly id: string
  readonly scope: MultiApprovalScope
  readonly eligibleApproverIds: readonly string[]
  readonly threshold: number
  readonly cancelThreshold?: number
  readonly timeLockSeconds: number
  readonly initialApproverIds?: readonly string[]
  readonly nowMs?: number
}

function uniqueNonEmpty(ids: readonly string[]): string[] {
  const out: string[] = []
  for (const raw of ids) {
    const id = raw.trim()
    if (!id) throw new Error('Approver identifier cannot be empty.')
    if (!out.includes(id)) out.push(id)
  }
  return out
}

function deriveActiveStage(params: {
  readonly approvedCount: number
  readonly threshold: number
  readonly timeLockSeconds: number
  readonly quorumReachedAtMs: number | null
  readonly nowMs: number
}): {
  readonly stage: MultiApprovalStage
  readonly quorumReachedAtMs: number | null
  readonly executableAtMs: number | null
} {
  if (params.approvedCount === 0) {
    return { executableAtMs: null, quorumReachedAtMs: null, stage: 'requested' }
  }
  if (params.approvedCount < params.threshold) {
    return { executableAtMs: null, quorumReachedAtMs: null, stage: 'collecting' }
  }
  const reachedAt = params.quorumReachedAtMs ?? params.nowMs
  const executableAt = reachedAt + params.timeLockSeconds * 1000
  if (params.timeLockSeconds > 0 && params.nowMs < executableAt) {
    return { executableAtMs: executableAt, quorumReachedAtMs: reachedAt, stage: 'timelock' }
  }
  return { executableAtMs: executableAt, quorumReachedAtMs: reachedAt, stage: 'ready' }
}

export function createMultiApprovalRequest(input: CreateMultiApprovalInput): MultiApprovalState {
  const id = input.id.trim()
  if (!id) {
    throw new Error('MultiApprovalRequest requires a non-empty id.')
  }
  const eligible = uniqueNonEmpty(input.eligibleApproverIds)
  if (eligible.length === 0) {
    throw new Error('MultiApprovalRequest requires at least one eligible approver.')
  }
  if (!Number.isInteger(input.threshold) || input.threshold < 1 || input.threshold > eligible.length) {
    throw new Error(`MultiApprovalRequest threshold must be between 1 and ${eligible.length}.`)
  }
  const cancelThreshold = input.cancelThreshold ?? input.threshold
  if (!Number.isInteger(cancelThreshold) || cancelThreshold < 1 || cancelThreshold > eligible.length) {
    throw new Error(`MultiApprovalRequest cancelThreshold must be between 1 and ${eligible.length}.`)
  }
  if (
    !Number.isInteger(input.timeLockSeconds) ||
    input.timeLockSeconds < 0 ||
    input.timeLockSeconds > MAX_TIMELOCK_SECONDS
  ) {
    throw new Error(`MultiApprovalRequest timeLockSeconds must be between 0 and ${MAX_TIMELOCK_SECONDS}.`)
  }

  const nowMs = input.nowMs ?? Date.now()
  const initialApproved = uniqueNonEmpty(input.initialApproverIds ?? [])
  for (const approver of initialApproved) {
    if (!eligible.includes(approver)) {
      throw new Error(`Initial approver "${approver}" is not in eligibleApproverIds.`)
    }
  }

  const derived = deriveActiveStage({
    approvedCount: initialApproved.length,
    nowMs,
    quorumReachedAtMs: null,
    threshold: input.threshold,
    timeLockSeconds: input.timeLockSeconds,
  })

  return Object.freeze({
    approvedByIds: Object.freeze(initialApproved),
    cancelThreshold,
    cancelledAtMs: null,
    cancelledByIds: Object.freeze([]),
    createdAtMs: nowMs,
    eligibleApproverIds: Object.freeze(eligible),
    executableAtMs: derived.executableAtMs,
    executedAtMs: null,
    id,
    quorumReachedAtMs: derived.quorumReachedAtMs,
    scope: input.scope,
    stage: derived.stage,
    threshold: input.threshold,
    timeLockSeconds: input.timeLockSeconds,
  })
}

export function syncMultiApprovalClock(state: MultiApprovalState, nowMs: number = Date.now()): MultiApprovalState {
  if (state.stage !== 'timelock' || state.executableAtMs === null) {
    return state
  }
  if (nowMs < state.executableAtMs) {
    return state
  }
  return Object.freeze({
    ...state,
    stage: 'ready',
  })
}

export function recordMultiApprovalVote(
  state: MultiApprovalState,
  approverId: string,
  nowMs: number = Date.now(),
): MultiApprovalState {
  if (state.stage === 'executed' || state.stage === 'cancelled') {
    throw new Error(`Cannot confirm a request that is already ${state.stage}.`)
  }
  const actor = approverId.trim()
  if (!state.eligibleApproverIds.includes(actor)) {
    throw new Error(`"${actor}" is not an eligible approver for request "${state.id}".`)
  }
  if (state.approvedByIds.includes(actor)) {
    return syncMultiApprovalClock(state, nowMs)
  }

  const nextApproved = [...state.approvedByIds, actor]
  const derived = deriveActiveStage({
    approvedCount: nextApproved.length,
    nowMs,
    quorumReachedAtMs: state.quorumReachedAtMs,
    threshold: state.threshold,
    timeLockSeconds: state.timeLockSeconds,
  })

  return Object.freeze({
    ...state,
    approvedByIds: Object.freeze(nextApproved),
    executableAtMs: derived.executableAtMs,
    quorumReachedAtMs: derived.quorumReachedAtMs,
    stage: derived.stage,
  })
}

/**
 * Single-key emergency brake (`research/18` §1, §2.5): stretches the delay to a fixed higher duration.
 * Raising the delay also pushes back a request that already reached quorum so the owner has time to
 * gather a cancel quorum.
 */
export function stretchMultiApprovalDelay(
  state: MultiApprovalState,
  fixedNewTimeLockSeconds: number,
  nowMs: number = Date.now(),
): MultiApprovalState {
  if (state.stage === 'executed' || state.stage === 'cancelled') {
    throw new Error(`Cannot extend delay on a request that is already ${state.stage}.`)
  }
  if (
    !Number.isInteger(fixedNewTimeLockSeconds) ||
    fixedNewTimeLockSeconds <= state.timeLockSeconds ||
    fixedNewTimeLockSeconds > MAX_TIMELOCK_SECONDS
  ) {
    throw new Error('Brake delay must be a fixed integer greater than the current delay and at most 90 days.')
  }

  const derived = deriveActiveStage({
    approvedCount: state.approvedByIds.length,
    nowMs,
    quorumReachedAtMs: state.quorumReachedAtMs,
    threshold: state.threshold,
    timeLockSeconds: fixedNewTimeLockSeconds,
  })

  return Object.freeze({
    ...state,
    executableAtMs: derived.executableAtMs,
    quorumReachedAtMs: derived.quorumReachedAtMs,
    stage: derived.stage,
    timeLockSeconds: fixedNewTimeLockSeconds,
  })
}

export function executeMultiApproval(state: MultiApprovalState, nowMs: number = Date.now()): MultiApprovalState {
  const synced = syncMultiApprovalClock(state, nowMs)
  if (synced.stage !== 'ready') {
    throw new Error(`Cannot execute request in stage "${synced.stage}"; stage must be "ready".`)
  }
  return Object.freeze({
    ...synced,
    executedAtMs: nowMs,
    stage: 'executed',
  })
}

export function cancelMultiApproval(
  state: MultiApprovalState,
  cancellerId: string,
  nowMs: number = Date.now(),
): MultiApprovalState {
  if (state.stage === 'executed' || state.stage === 'cancelled') {
    throw new Error(`Cannot cancel a request that is already ${state.stage}.`)
  }
  const actor = cancellerId.trim()
  if (!state.eligibleApproverIds.includes(actor)) {
    throw new Error(`"${actor}" is not an eligible member for request "${state.id}".`)
  }
  const nextCancelled = state.cancelledByIds.includes(actor)
    ? [...state.cancelledByIds]
    : [...state.cancelledByIds, actor]
  if (nextCancelled.length >= state.cancelThreshold) {
    return Object.freeze({
      ...state,
      cancelledAtMs: nowMs,
      cancelledByIds: Object.freeze(nextCancelled),
      stage: 'cancelled',
    })
  }
  return Object.freeze({
    ...syncMultiApprovalClock(state, nowMs),
    cancelledByIds: Object.freeze(nextCancelled),
  })
}

export interface MultiApprovalView {
  readonly stage: MultiApprovalStage
  readonly confirmedCount: number
  readonly requiredCount: number
  readonly totalCount: number
  readonly cancelCount: number
  readonly cancelRequiredCount: number
  readonly remainingDelaySeconds: number
  readonly progressRatio: number
  readonly canConfirm: boolean
  readonly canExecute: boolean
  readonly canCancel: boolean
  readonly isTerminal: boolean
}

export function selectMultiApprovalView(state: MultiApprovalState, nowMs: number = Date.now()): MultiApprovalView {
  const synced = syncMultiApprovalClock(state, nowMs)
  const confirmedCount = synced.approvedByIds.length
  const requiredCount = synced.threshold
  const totalCount = synced.eligibleApproverIds.length
  const remainingDelaySeconds =
    synced.stage === 'timelock' && synced.executableAtMs !== null
      ? Math.max(0, Math.ceil((synced.executableAtMs - nowMs) / 1000))
      : 0
  const isTerminal = synced.stage === 'executed' || synced.stage === 'cancelled'
  const canConfirm = !isTerminal && confirmedCount < requiredCount
  const canExecute = synced.stage === 'ready'
  const canCancel = !isTerminal

  return Object.freeze({
    canCancel,
    canConfirm,
    canExecute,
    cancelCount: synced.cancelledByIds.length,
    cancelRequiredCount: synced.cancelThreshold,
    confirmedCount,
    isTerminal,
    progressRatio: Math.min(1, confirmedCount / requiredCount),
    remainingDelaySeconds,
    requiredCount,
    stage: synced.stage,
    totalCount,
  })
}

export interface DurationUnitLabels {
  readonly days: string
  readonly hours: string
  readonly minutes: string
  readonly seconds: string
}

const DEFAULT_DURATION_UNITS: DurationUnitLabels = {
  days: 'd',
  hours: 'h',
  minutes: 'm',
  seconds: 's',
}

/** Compact, human-readable tabular countdown (`1d 04h`, `12m 08s`, `30s`) with zero technical codes. */
export function formatRemainingDelay(totalSeconds: number, units: DurationUnitLabels = DEFAULT_DURATION_UNITS): string {
  const clamped = Math.max(0, Math.ceil(totalSeconds))
  const days = Math.floor(clamped / 86_400)
  const hours = Math.floor((clamped % 86_400) / 3600)
  const minutes = Math.floor((clamped % 3600) / 60)
  const seconds = clamped % 60
  const pad = (n: number) => String(n).padStart(2, '0')

  if (days > 0) {
    return `${days}${units.days} ${pad(hours)}${units.hours}`
  }
  if (hours > 0) {
    return `${hours}${units.hours} ${pad(minutes)}${units.minutes}`
  }
  if (minutes > 0) {
    return `${minutes}${units.minutes} ${pad(seconds)}${units.seconds}`
  }
  return `${seconds}${units.seconds}`
}
