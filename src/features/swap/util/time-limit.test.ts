import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals'

import { within } from './time-limit'

describe('a read with a time limit', () => {
  beforeEach(() => {
    jest.useFakeTimers()
  })
  afterEach(() => {
    jest.useRealTimers()
  })

  it('gives the answer that comes in time, and leaves no timer behind', async () => {
    await expect(within(Promise.resolve(7), 1_000, 0)).resolves.toBe(7)
    expect(jest.getTimerCount()).toBe(0)
  })

  it('gives the fallback when no answer comes in time', async () => {
    let ended = false
    const read = within(new Promise<number>(() => undefined), 1_000, 0).finally(() => {
      ended = true
    })
    await jest.advanceTimersByTimeAsync(999)
    expect(ended).toBe(false)
    await jest.advanceTimersByTimeAsync(1)
    await expect(read).resolves.toBe(0)
  })

  it('passes an error through', async () => {
    await expect(within(Promise.reject(new Error('offline')), 1_000, 0)).rejects.toThrow('offline')
    expect(jest.getTimerCount()).toBe(0)
  })
})
