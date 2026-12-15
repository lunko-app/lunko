import { describe, expect, it, jest } from '@jest/globals'

import {
  dragOpensBar,
  handleArrow,
  START_TRACK,
  type ScrollTrack,
  trackScroll,
} from '@/features/my-lunko/util/bar-fold'
import { ALL_ON, MODES } from '@/features/my-lunko/util/features'
import {
  BAR_PLACEMENTS,
  DEFAULT_LAYOUT_CHOICE,
  type LayoutChoice,
  parseLayoutChoice,
  resetRearrangeInChoice,
  resolveBarState,
} from '@/features/my-lunko/util/layout'

jest.mock('@/core/build-flags', () => ({
  ...jest.requireActual<typeof import('@/core/build-flags')>('@/core/build-flags'),
  BUILD_FLAGS: { community: true },
}))

const hides: LayoutChoice = { ...DEFAULT_LAYOUT_CHOICE, barMode: 'autohide' }

/** Feeds a list of scroll offsets and returns every answer that was not null. */
function run(offsets: readonly number[], delta = 24): (boolean | null)[] {
  let track: ScrollTrack = START_TRACK
  const answers: (boolean | null)[] = []
  for (const y of offsets) {
    const step = trackScroll(track, y, delta)
    track = step.track
    answers.push(step.fold)
  }
  return answers
}

describe('the hiding bar: Bar «Always · Hides»', () => {
  it('starts as «Always» and reads «Hides» back from the phone; anything else is «Always»', () => {
    expect(DEFAULT_LAYOUT_CHOICE.barMode).toBe('always')
    expect(parseLayoutChoice(undefined).barMode).toBe('always')
    expect(parseLayoutChoice(JSON.stringify({ preset: 'side' })).barMode).toBe('always')
    expect(parseLayoutChoice(JSON.stringify({ barMode: 'sometimes', preset: 'top' })).barMode).toBe('always')
    const saved = parseLayoutChoice(JSON.stringify({ barMode: 'autohide', preset: 'island' }))
    expect(saved.barMode).toBe('autohide')
    expect(saved.preset).toBe('island')
  })

  it('works in all four places and in Custom', () => {
    for (const placement of BAR_PLACEMENTS) {
      const ready = resolveBarState(ALL_ON, { ...hides, placement, preset: placement })
      expect(ready.autoHide).toBe(true)
      expect(ready.placement).toBe(placement)
      const custom = resolveBarState(ALL_ON, { ...hides, placement, preset: 'custom' })
      expect(custom.autoHide).toBe(true)
      expect(custom.placement).toBe(placement)
      expect(resolveBarState(ALL_ON, { ...DEFAULT_LAYOUT_CHOICE, placement, preset: placement }).autoHide).toBe(false)
    }
  })

  it('leaves a bar that is already hidden for two items as it was', () => {
    const messenger = resolveBarState(MODES.messenger, hides)
    expect(messenger.barHidden).toBe(true)
    expect(messenger.autoHide).toBe(false)
    expect(messenger.menuInHeader).toBe(true)
  })

  it('keeps the same items, Menu entry and badge rules: «Hides» changes only when the bar shows', () => {
    const always = resolveBarState(ALL_ON, DEFAULT_LAYOUT_CHOICE)
    const hiding = resolveBarState(ALL_ON, hides)
    expect(hiding.items).toEqual(always.items)
    expect(hiding.menuInHeader).toBe(always.menuInHeader)
    expect(hiding.chatsInMenu).toBe(always.chatsInMenu)
  })

  it('survives «Reset» in Rearrange, which only resets the layout moved on the screen', () => {
    expect(resetRearrangeInChoice({ ...hides, placement: 'top', preset: 'top' }).barMode).toBe('autohide')
    expect(resetRearrangeInChoice(DEFAULT_LAYOUT_CHOICE).barMode).toBe('always')
  })

  it('points the folded handle away from its edge and the open bar back to it', () => {
    expect(handleArrow('bottom', true)).toBe('caret-up')
    expect(handleArrow('island', true)).toBe('caret-up')
    expect(handleArrow('top', true)).toBe('caret-down')
    expect(handleArrow('side', true)).toBe('caret-right')
    expect(handleArrow('bottom', false)).toBe('caret-down')
    expect(handleArrow('island', false)).toBe('caret-down')
    expect(handleArrow('top', false)).toBe('caret-up')
    expect(handleArrow('side', false)).toBe('caret-left')
  })

  it('opens the bar only by a drag away from its edge, long enough and mostly that way', () => {
    expect(dragOpensBar('bottom', 0, -20, 12)).toBe(true)
    expect(dragOpensBar('island', 3, -14, 12)).toBe(true)
    expect(dragOpensBar('bottom', 0, 20, 12)).toBe(false)
    expect(dragOpensBar('bottom', 0, -8, 12)).toBe(false)
    expect(dragOpensBar('bottom', 30, -20, 12)).toBe(false)
    expect(dragOpensBar('top', 0, 20, 12)).toBe(true)
    expect(dragOpensBar('top', 0, -20, 12)).toBe(false)
    expect(dragOpensBar('side', 20, 2, 12)).toBe(true)
    expect(dragOpensBar('side', -20, 2, 12)).toBe(false)
    expect(dragOpensBar('side', 14, 30, 12)).toBe(false)
  })

  it('folds after a run down, returns after a run up, and returns at the top of a list', () => {
    expect(run([10, 20, 30])).toEqual([null, null, true])
    expect(run([100, 120, 140, 130, 110, 100])).toEqual([true, null, true, null, false, null])
    expect(run([40, 0])).toEqual([true, false])
  })

  it('does not answer to a jitter: short moves back and forth never add up', () => {
    expect(run([50, 60, 50, 60, 50, 60, 50])).toEqual([true, null, null, null, null, null, null])
    expect(run([10, 20, 15, 25, 20, 30])).toEqual([null, null, null, null, null, null])
  })

  it('keeps asking for the same during a long scroll, and turns only after a run the other way', () => {
    expect(run([30, 60, 90, 120])).toEqual([true, true, true, true])
    const answers = run([30, 40, 50, 40, 10])
    expect(answers[0]).toBe(true)
    expect(answers[4]).toBe(false)
  })
})
