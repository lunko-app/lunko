import { describe, expect, it } from '@jest/globals'

import { countSecretTap, SECRET_TAPS, type TapState } from '@/features/dev/dev-secret-taps'

describe('countSecretTap', () => {
  const start: TapState = { count: 0, firstAt: 0 }

  it('completes the series on the seventh quick tap and starts over', () => {
    let state = start
    for (let tap = 1; tap < SECRET_TAPS; tap += 1) {
      const result = countSecretTap(state, 1_000 + tap * 200)
      expect(result.done).toBe(false)
      state = result.state
    }
    const last = countSecretTap(state, 1_000 + SECRET_TAPS * 200)
    expect(last.done).toBe(true)
    expect(last.state).toEqual({ count: 0, firstAt: 0 })
  })

  it('starts a new series when the taps are too slow', () => {
    let state = countSecretTap(start, 1_000).state
    state = countSecretTap(state, 1_500).state
    const late = countSecretTap(state, 5_000)
    expect(late.done).toBe(false)
    expect(late.state).toEqual({ count: 1, firstAt: 5_000 })
  })
})
