import { describe, expect, it } from '@jest/globals'

import { type RiskTick, tickFor } from './risk-tick'

type Line = 'checking' | 'unknown' | 'danger'

/** Walks the lines a screen shows in turn, with the person's ticks in between. */
function walk(steps: (Line | 'tick')[]): RiskTick<Line> {
  let tick: RiskTick<Line> = { given: false, line: 'checking' }
  for (const step of steps) {
    tick = step === 'tick' ? { given: true, line: tick.line } : tickFor(tick, step)
  }
  return tick
}

describe('the tick under a risk line', () => {
  it('belongs to the line it was given under', () => {
    expect(walk(['unknown', 'tick'])).toEqual({ given: true, line: 'unknown' })
    expect(walk(['danger', 'tick', 'danger'])).toEqual({ given: true, line: 'danger' })
  })

  it('goes away when signals that could not be read turn out dangerous', () => {
    expect(walk(['unknown', 'tick', 'danger'])).toEqual({ given: false, line: 'danger' })
  })

  it('does not come back when the line turns back', () => {
    expect(walk(['danger', 'tick', 'checking', 'danger'])).toEqual({ given: false, line: 'danger' })
  })
})
