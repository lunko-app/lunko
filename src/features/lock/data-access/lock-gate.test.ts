import { beforeEach, describe, expect, it, jest } from '@jest/globals'

import {
  $lockLayer,
  endMoneySession,
  lockEntry,
  moneySessionOpen,
  requireUnlock,
  settleCancelled,
  settleUnlocked,
  settleWiped,
} from '@/features/lock/data-access/lock-gate'

let mockOn = true
jest.mock('@/features/lock/data-access/lock-store', () => ({ appLock: () => ({ isOn: () => mockOn }) }))

describe('lock gate', () => {
  beforeEach(() => {
    mockOn = true
    settleWiped()
  })

  it('says yes at once with the lock off', async () => {
    mockOn = false
    await expect(requireUnlock('sign')).resolves.toBe(true)
    expect($lockLayer.get()).toBeNull()
  })

  it('raises the layer and answers yes after an unlock', async () => {
    const asked = requireUnlock('sign')
    expect($lockLayer.get()).toEqual({ cancellable: true, purpose: 'sign' })
    settleUnlocked()
    await expect(asked).resolves.toBe(true)
    expect($lockLayer.get()).toBeNull()
  })

  it('answers no on a cancel and keeps the entry lock up', async () => {
    lockEntry()
    const asked = requireUnlock('key')
    expect($lockLayer.get()).toEqual({ cancellable: false, purpose: 'open' })
    settleCancelled()
    await expect(asked).resolves.toBe(false)
    expect($lockLayer.get()).toEqual({ cancellable: false, purpose: 'open' })
  })

  it('keeps Money open while the person stays, until they leave', async () => {
    const first = requireUnlock('money')
    settleUnlocked()
    await expect(first).resolves.toBe(true)
    expect(moneySessionOpen()).toBe(true)
    await expect(requireUnlock('money')).resolves.toBe(true)
    endMoneySession()
    void requireUnlock('money')
    expect($lockLayer.get()?.purpose).toBe('money')
  })

  it('never keeps Money open across an entry lock', async () => {
    const first = requireUnlock('money')
    settleUnlocked()
    await first
    lockEntry()
    expect(moneySessionOpen()).toBe(false)
  })

  it('says no to every ask on a wipe', async () => {
    const sign = requireUnlock('sign')
    const key = requireUnlock('key')
    settleWiped()
    await expect(sign).resolves.toBe(false)
    await expect(key).resolves.toBe(false)
    expect($lockLayer.get()).toBeNull()
  })
})
