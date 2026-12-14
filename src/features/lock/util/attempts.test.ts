import { describe, expect, it } from '@jest/globals'

import {
  carryOverBoot,
  NO_ATTEMPTS,
  pauseAfter,
  pauseLeft,
  recordWrong,
  triesLeft,
  type AttemptState,
} from './attempts'

const SECOND = 1000
const MINUTE = 60 * SECOND

function wrongTimes(count: number, elapsed = 10_000, boot = 7): AttemptState {
  let state = NO_ATTEMPTS
  for (let index = 0; index < count; index += 1) state = recordWrong(state, { boot, elapsed })
  return state
}

describe('the pause schedule', () => {
  it('lets five wrong PINs through, then pauses 30 s, 1 min, 5 min, 15 min and an hour', () => {
    expect([1, 2, 3, 4].map(pauseAfter)).toEqual([0, 0, 0, 0])
    expect([5, 6, 7, 8, 9, 10, 40].map(pauseAfter)).toEqual([
      30 * SECOND,
      MINUTE,
      5 * MINUTE,
      15 * MINUTE,
      60 * MINUTE,
      60 * MINUTE,
      60 * MINUTE,
    ])
  })

  it('counts the tries left before the first pause', () => {
    expect(triesLeft(NO_ATTEMPTS)).toBe(5)
    expect(triesLeft(wrongTimes(3))).toBe(2)
    expect(triesLeft(wrongTimes(5))).toBe(0)
    expect(triesLeft(wrongTimes(8))).toBe(0)
  })
})

describe('the pause clock', () => {
  it('runs on the boot clock: the pause ends once its time has passed in the same boot', () => {
    const state = wrongTimes(5, 10_000)
    expect(pauseLeft(state, { boot: 7, elapsed: 10_000 })).toBe(30 * SECOND)
    expect(pauseLeft(state, { boot: 7, elapsed: 25_000 })).toBe(15 * SECOND)
    expect(pauseLeft(state, { boot: 7, elapsed: 40_000 })).toBe(0)
  })

  it('starts the pause again from its full length after a reboot', () => {
    const state = wrongTimes(6, 10_000, 7)
    expect(pauseLeft(state, { boot: 8, elapsed: 2_000 })).toBe(MINUTE)
    expect(carryOverBoot(state, { boot: 8, elapsed: 2_000 })).toMatchObject({ pauseBoot: 8, pauseEnd: 62_000 })
  })

  it('has no pause before the fifth wrong PIN, whatever the clock says', () => {
    expect(pauseLeft(wrongTimes(4), { boot: 1, elapsed: 0 })).toBe(0)
  })
})
