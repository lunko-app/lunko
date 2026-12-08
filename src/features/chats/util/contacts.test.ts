import { describe, expect, it } from '@jest/globals'

import { claimState, nameToCheck, needsCheck, pauseAfter, withCheck, withClaim } from '@/features/chats/util/contacts'

const INBOX = 'ab'.repeat(32)
const NOW = 1_765_000_000_000
const DAY = 24 * 60 * 60 * 1000

describe('contacts', () => {
  it('shows no name until Edge confirms the claimed one', () => {
    const claimed = withClaim(undefined, INBOX, 'anna_k')
    expect(claimed.handle).toBeUndefined()
    expect(needsCheck(claimed, NOW)).toBe(true)

    const confirmed = withCheck(claimed, 'anna_k', 'bound', NOW)
    expect(confirmed).toMatchObject({ checkedAt: NOW, handle: 'anna_k', refused: false })
    expect(claimState(confirmed, 'anna_k')).toBe('confirmed')
    expect(needsCheck(confirmed, NOW + 1000)).toBe(false)
    expect(needsCheck(confirmed, NOW + DAY + 1)).toBe(true)
  })

  it('drops a name Edge says is not this inbox’s', () => {
    const confirmed = withCheck(withClaim(undefined, INBOX, 'anna_k'), 'anna_k', 'bound', NOW)
    const refused = withCheck(confirmed, 'anna_k', 'not_bound', NOW + DAY + 1)
    expect(refused.handle).toBeUndefined()
    expect(refused.refused).toBe(true)
    expect(claimState(refused, 'anna_k')).toBe('refused')
  })

  it('keeps asking while Edge cannot tell yet', () => {
    const claimed = withClaim(undefined, INBOX, 'anna_k')
    const unchanged = withCheck(claimed, 'anna_k', 'unsupported', NOW)
    expect(unchanged).toBe(claimed)
    expect(needsCheck(unchanged, NOW)).toBe(true)
    expect(claimState(unchanged, 'anna_k')).toBe('unchecked')
  })

  it('keeps a confirmed name when a forged link pairs the inbox with another name', () => {
    const confirmed = withCheck(withClaim(undefined, INBOX, 'anna_k'), 'anna_k', 'bound', NOW)
    expect(withClaim(confirmed, INBOX, 'anna_k')).toBe(confirmed)

    const forged = withClaim(confirmed, INBOX, 'mallory')
    expect(forged).toMatchObject({ handle: 'anna_k', pending: 'mallory', refused: false })
    expect(nameToCheck(forged)).toBe('mallory')
    expect(needsCheck(forged, NOW + 1000)).toBe(true)
    expect(claimState(forged, 'mallory')).toBe('unchecked')

    // Edge cannot tell yet: the friend keeps the confirmed name.
    expect(withCheck(forged, 'mallory', 'unsupported', NOW + 1000)).toBe(forged)
    // Edge says no: the forged name goes, the confirmed one stays.
    const after = withCheck(forged, 'mallory', 'not_bound', NOW + 1000)
    expect(after).toMatchObject({ checkedAt: NOW, claimed: 'anna_k', handle: 'anna_k', refused: false })
    expect(after.pending).toBeUndefined()
    expect(claimState(after, 'mallory')).toBe('refused')
    expect(claimState(after, 'anna_k')).toBe('confirmed')
  })

  it('takes a new name only once Edge confirms it for the inbox', () => {
    const confirmed = withCheck(withClaim(undefined, INBOX, 'anna_k'), 'anna_k', 'bound', NOW)
    const renamed = withCheck(withClaim(confirmed, INBOX, 'anna_new'), 'anna_new', 'bound', NOW + 1000)
    expect(renamed).toMatchObject({ claimed: 'anna_new', handle: 'anna_new', refused: false })
    expect(renamed.pending).toBeUndefined()
  })

  it('ignores an answer about a name the contact no longer asks about', () => {
    const confirmed = withCheck(withClaim(undefined, INBOX, 'anna_k'), 'anna_k', 'bound', NOW)
    const waiting = withClaim(confirmed, INBOX, 'other_name')
    expect(withCheck(waiting, 'mallory', 'bound', NOW + 1000)).toBe(waiting)
  })

  it('pauses checks after an answer that settled nothing, for as long as Edge asks when it is busy', () => {
    expect(pauseAfter('busy', 42)).toBe(42_000)
    expect(pauseAfter('busy', null)).toBe(60_000)
    expect(pauseAfter('busy', 0)).toBe(60_000)
    expect(pauseAfter('failed')).toBe(60_000)
    expect(pauseAfter('unsupported')).toBe(600_000)
  })
})
