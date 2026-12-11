import { describe, expect, it } from '@jest/globals'

import {
  cancelMultiApproval,
  createMultiApprovalRequest,
  executeMultiApproval,
  formatRemainingDelay,
  recordMultiApprovalVote,
  selectMultiApprovalView,
  stretchMultiApprovalDelay,
  syncMultiApprovalClock,
} from './multi-approval'

describe('Seam (4) — Multi-confirmation request state machine', () => {
  it('progresses cleanly across requested -> collecting -> timelock -> ready -> executed', () => {
    const t0 = 1_797_000_000_000
    let state = createMultiApprovalRequest({
      eligibleApproverIds: ['key-phone', 'key-hardware', 'key-backup'],
      id: 'req-vault-1',
      nowMs: t0,
      scope: 'vault',
      threshold: 2,
      timeLockSeconds: 86_400,
    })
    expect(state.stage).toBe('requested')
    expect(selectMultiApprovalView(state, t0).confirmedCount).toBe(0)

    state = recordMultiApprovalVote(state, 'key-phone', t0 + 1000)
    expect(state.stage).toBe('collecting')
    expect(selectMultiApprovalView(state, t0 + 1000)).toMatchObject({
      canConfirm: true,
      canExecute: false,
      confirmedCount: 1,
      requiredCount: 2,
      totalCount: 3,
    })

    // Reaching 2 of 3 enters timelock
    const quorumAt = t0 + 5000
    state = recordMultiApprovalVote(state, 'key-hardware', quorumAt)
    expect(state.stage).toBe('timelock')
    expect(selectMultiApprovalView(state, quorumAt + 3600 * 1000).remainingDelaySeconds).toBe(86_400 - 3600)
    expect(() => executeMultiApproval(state, quorumAt + 3600 * 1000)).toThrow(/stage must be "ready"/)

    // After 24h delay elapses, transitions to ready and executes
    const afterDelay = quorumAt + 86_400 * 1000
    state = syncMultiApprovalClock(state, afterDelay)
    expect(state.stage).toBe('ready')
    state = executeMultiApproval(state, afterDelay + 500)
    expect(state.stage).toBe('executed')
    expect(selectMultiApprovalView(state, afterDelay + 500).isTerminal).toBe(true)
  })

  it('supports Family and Team scopes, zero-timelock direct readiness, fixed brake extension and quorum cancel', () => {
    const t0 = 1_797_000_000_000
    let family = createMultiApprovalRequest({
      eligibleApproverIds: ['parent-a', 'parent-b'],
      id: 'req-family-1',
      initialApproverIds: ['parent-a'],
      nowMs: t0,
      scope: 'family',
      threshold: 2,
      timeLockSeconds: 0,
    })
    expect(family.stage).toBe('collecting')

    // Zero timelock goes straight to ready on 2nd confirmation
    family = recordMultiApprovalVote(family, 'parent-b', t0 + 2000)
    expect(family.stage).toBe('ready')

    // Stretching delay via fixed brake pushes a ready request back into timelock (research/18 §1)
    family = stretchMultiApprovalDelay(family, 604_800, t0 + 3000)
    expect(family.stage).toBe('timelock')
    expect(selectMultiApprovalView(family, t0 + 3000).remainingDelaySeconds).toBe(604_799)

    // Quorum cancellation requires 2 cancel votes
    let team = createMultiApprovalRequest({
      eligibleApproverIds: ['m1', 'm2', 'm3'],
      id: 'req-team-1',
      initialApproverIds: ['m1', 'm2'],
      nowMs: t0,
      scope: 'team',
      threshold: 2,
      timeLockSeconds: 3600,
    })
    expect(team.stage).toBe('timelock')
    team = cancelMultiApproval(team, 'm1', t0 + 10_000)
    expect(team.stage).toBe('timelock')
    team = cancelMultiApproval(team, 'm3', t0 + 15_000)
    expect(team.stage).toBe('cancelled')
    expect(formatRemainingDelay(90_000)).toBe('1d 01h')
    expect(formatRemainingDelay(750)).toBe('12m 30s')
  })
})
