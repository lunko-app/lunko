import { describe, expect, it, jest } from '@jest/globals'

import { ALL_ON, MODES } from '@/features/my-lunko/util/features'
import {
  BAR_PLACEMENTS,
  type BarItemId,
  customBarSwitch,
  canHideScreenBlock,
  chatFilterIds,
  isBarItemAvailable,
  isCommunityChatView,
  DEFAULT_LAYOUT_CHOICE,
  type LayoutChoice,
  listHiddenEntries,
  moveBarItemInChoice,
  moveBarPlacementInChoice,
  moveBlockInChoice,
  parseLayoutChoice,
  resetRearrangeInChoice,
  resolveBarState,
  restoreHiddenEntryInChoice,
  setBarItemHiddenInChoice,
  setBlockHiddenInChoice,
} from '@/features/my-lunko/util/layout'
import { TOKENS } from '@/ui/tokens.generated'

// The community preview is on for these tests; the build without it has its own tests.
jest.mock('@/core/build-flags', () => ({
  ...jest.requireActual<typeof import('@/core/build-flags')>('@/core/build-flags'),
  BUILD_FLAGS: { community: true },
}))
const mockFlags = jest.requireMock<{ BUILD_FLAGS: { community: boolean } }>('@/core/build-flags').BUILD_FLAGS

describe('My LUNKO Unified Bar, 4 Placements, Custom Layout & Wallet-only Mode', () => {
  it('defaults to Bottom bar with Chats · Money · Lunko · Menu and horizontal chat filters', () => {
    const choice = parseLayoutChoice(undefined)
    expect(choice).toEqual(DEFAULT_LAYOUT_CHOICE)
    const resolved = resolveBarState(ALL_ON, choice)
    expect(resolved.placement).toBe('bottom')
    expect(resolved.items).toEqual(['chats', 'money', 'lunko', 'menu'])
    expect(resolved.barHidden).toBe(false)
    expect(resolved.menuInHeader).toBe(false)
    expect(resolved.chatsInMenu).toBe(false)
    expect(resolved.showLabels).toBe(true)
    expect(resolved.swipeTabs).toBe(false)
    expect(resolved.filtersInSideRail).toBe(false)
  })

  it('resolves Island, Top and Side presets according to MY_LUNKO §§46–49', () => {
    for (const placement of BAR_PLACEMENTS) {
      const resolved = resolveBarState(ALL_ON, { ...DEFAULT_LAYOUT_CHOICE, placement, preset: placement })
      expect(resolved.placement).toBe(placement)
      if (placement === 'island') {
        expect(resolved.showLabels).toBe(false)
        expect(resolved.items).toEqual(['chats', 'money', 'lunko', 'menu'])
        expect(resolved.menuInHeader).toBe(false)
      }
      if (placement === 'top') {
        // Menu moves to the 3-line header button; section strip under header holds Chats · Money · Lunko
        expect(resolved.items).toEqual(['chats', 'money', 'lunko'])
        expect(resolved.menuInHeader).toBe(true)
        expect(resolved.swipeTabs).toBe(true)
      }
      if (placement === 'side') {
        expect(resolved.filtersInSideRail).toBe(true)
        expect(resolved.items).toContain('menu')
        expect(resolved.menuInHeader).toBe(false)
      }
    }
  })

  it('hides a 2-item bar in Messenger only mode on Bottom/Island and exposes Menu in the header', () => {
    const bottom = resolveBarState(MODES.messenger, { ...DEFAULT_LAYOUT_CHOICE, placement: 'bottom', preset: 'bottom' })
    expect(bottom.barHidden).toBe(true)
    expect(bottom.menuInHeader).toBe(true)

    const island = resolveBarState(MODES.messenger, { ...DEFAULT_LAYOUT_CHOICE, placement: 'island', preset: 'island' })
    expect(island.barHidden).toBe(true)
    expect(island.menuInHeader).toBe(true)
  })

  it('moves Chats to Menu with counter in Wallet only mode across all 4 placements', () => {
    for (const placement of BAR_PLACEMENTS) {
      const resolved = resolveBarState(MODES.wallet, { ...DEFAULT_LAYOUT_CHOICE, placement, preset: placement })
      expect(resolved.chatsInMenu).toBe(true)
      expect(resolved.items).not.toContain('chats')
      expect(resolved.items).toContain('money')
    }
  })

  it('enforces Custom invariants: Chats cannot be removed (except Wallet only), 2..5 cap, disabled features vanish, Menu always reachable', () => {
    const customWithoutChatsOrMenu: LayoutChoice = {
      barOrder: ['money', 'lunko', 'market', 'moments', 'channels', 'saved'],
      placement: 'bottom',
      preset: 'custom',
      sectionPlaces: {
        channels: 'bar',
        market: 'bar',
        moments: 'bar',
        rooms: 'default',
        saved: 'bar',
      },
      showLabels: true,
      swipeTabs: true,
    }
    const resolved = resolveBarState(ALL_ON, customWithoutChatsOrMenu)
    // Chats re-inserted as core, capped at 5 items, Menu reachable via header because not on bar
    expect(resolved.items).toContain('chats')
    expect(resolved.items.length).toBeLessThanOrEqual(5)
    expect(resolved.menuInHeader).toBe(true)
    expect(resolved.swipeTabs).toBe(true)

    // Switch off Money & Lens -> money, lunko and market automatically disappear from Custom bar
    const withMoneyAndLensOff = resolveBarState(
      { ...ALL_ON, lens: false, money: false, swap: false },
      customWithoutChatsOrMenu,
    )
    expect(withMoneyAndLensOff.items).not.toContain('money')
    expect(withMoneyAndLensOff.items).not.toContain('lunko')
    expect(withMoneyAndLensOff.items).not.toContain('market')
    expect(withMoneyAndLensOff.items).toContain('chats')
  })

  it('supports 3 places for secondary sections (default, bar, menu)', () => {
    const choice: LayoutChoice = {
      ...DEFAULT_LAYOUT_CHOICE,
      sectionPlaces: {
        channels: 'menu',
        market: 'bar',
        moments: 'default',
        rooms: 'default',
        saved: 'menu',
      },
    }
    const resolved = resolveBarState(ALL_ON, choice)
    expect(resolved.items).toContain('market')
    expect(resolved.menuSections).toEqual(['channels', 'saved'])
    expect(resolved.defaultSections.has('market')).toBe(false)
    expect(resolved.defaultSections.has('moments')).toBe(true)
  })

  it('rearranges and hides screen blocks & bar items while protecting core blocks ("My funds", "Saved", "Lens", "Chats")', () => {
    let choice: LayoutChoice = { ...DEFAULT_LAYOUT_CHOICE }

    // Core non-hideable blocks cannot be hidden even if requested or loaded from corrupted JSON
    expect(canHideScreenBlock('money', 'funds')).toBe(false)
    expect(canHideScreenBlock('chats', 'saved')).toBe(false)
    expect(canHideScreenBlock('lunko', 'lens')).toBe(false)
    expect(setBlockHiddenInChoice(choice, 'money', 'funds', true)).toBe(choice)
    expect(setBlockHiddenInChoice(choice, 'chats', 'saved', true)).toBe(choice)
    expect(setBlockHiddenInChoice(choice, 'lunko', 'lens', true)).toBe(choice)
    expect(setBarItemHiddenInChoice(choice, 'chats', true)).toBe(choice)

    // Reorder Money blocks: move 'funds' down below 'quick'
    choice = moveBlockInChoice(choice, 'money', 'funds', 1)
    expect(choice.blocks?.moneyOrder).toEqual(['quick', 'funds', 'market', 'activity'])

    // Hide 'market' on Money, 'moments' on Chats, 'hints' on Lunko, and 'menu' on the Bar
    choice = setBlockHiddenInChoice(choice, 'money', 'market', true)
    choice = setBlockHiddenInChoice(choice, 'chats', 'moments', true)
    choice = setBlockHiddenInChoice(choice, 'lunko', 'hints', true)
    choice = setBarItemHiddenInChoice(choice, 'menu', true)

    // Hiding Menu from the bar moves Menu to the 3-line header button automatically
    const barAfterHide = resolveBarState(ALL_ON, choice)
    expect(barAfterHide.items).toEqual(['chats', 'money', 'lunko'])
    expect(barAfterHide.menuInHeader).toBe(true)

    // Reorder bar items (`lunko` earlier before `money`) and move bar to Island
    choice = moveBarItemInChoice(choice, ALL_ON, 'lunko', -1)
    choice = moveBarPlacementInChoice(choice, 'island')
    const islandBar = resolveBarState(ALL_ON, choice)
    expect(islandBar.placement).toBe('island')
    expect(islandBar.items).toEqual(['chats', 'lunko', 'money'])

    // Persistence round-trip keeps rearranged order and strips any injected invalid hides
    const roundTripped = parseLayoutChoice(
      JSON.stringify({
        ...choice,
        blocks: {
          ...choice.blocks,
          chatsHidden: ['moments', 'saved'],
          moneyHidden: ['market', 'funds'],
        },
        hiddenBarItems: ['chats', 'menu'],
      }),
    )
    expect(roundTripped.blocks?.moneyHidden).toEqual(['market'])
    expect(roundTripped.blocks?.chatsHidden).toEqual(['moments'])
    expect(roundTripped.hiddenBarItems).toEqual(['menu'])

    // All 4 hidden items appear in "Hidden" and restore in 1 tap
    const hidden = listHiddenEntries(roundTripped)
    expect(hidden).toEqual([
      { item: 'menu', kind: 'bar' },
      { blockId: 'moments', kind: 'block', screen: 'chats' },
      { blockId: 'market', kind: 'block', screen: 'money' },
      { blockId: 'hints', kind: 'block', screen: 'lunko' },
    ])

    const restoredOne = restoreHiddenEntryInChoice(roundTripped, hidden[2]!)
    expect(restoredOne.blocks?.moneyHidden).toEqual([])

    // Reset returns the ready layout and clears every hidden block and bar item
    const reset = resetRearrangeInChoice(restoredOne)
    expect(reset.preset).toBe('island')
    expect(listHiddenEntries(reset)).toHaveLength(0)
    expect(reset.blocks?.moneyOrder).toEqual(['funds', 'quick', 'market', 'activity'])
  })
})

describe('a build without the community preview', () => {
  function withoutCommunity(check: () => void) {
    mockFlags.community = false
    try {
      check()
    } finally {
      mockFlags.community = true
    }
  }

  it('offers no Moments, channels or rooms anywhere in the bar or the menu', () => {
    withoutCommunity(() => {
      for (const item of ['moments', 'channels', 'rooms'] as const) {
        expect(isBarItemAvailable(item, ALL_ON)).toBe(false)
      }
      expect(isBarItemAvailable('saved', ALL_ON)).toBe(true)
      const resolved = resolveBarState(ALL_ON, DEFAULT_LAYOUT_CHOICE)
      for (const section of ['moments', 'channels', 'rooms'] as const) {
        expect(resolved.menuSections).not.toContain(section)
        expect(resolved.defaultSections.has(section)).toBe(false)
      }
    })
  })

  it('keeps only the All and Personal chat filters', () => {
    expect(chatFilterIds()).toEqual(['all', 'personal', 'groups', 'channels', 'rooms'])
    withoutCommunity(() => {
      expect(chatFilterIds()).toEqual(['all', 'personal'])
    })
    expect(isCommunityChatView('groups')).toBe(true)
    expect(isCommunityChatView('moments')).toBe(true)
    expect(isCommunityChatView('saved')).toBe(false)
    expect(isCommunityChatView('personal')).toBe(false)
  })

  it('offers nothing of the community preview to restore', () => {
    const hidden = setBlockHiddenInChoice(
      setBarItemHiddenInChoice(DEFAULT_LAYOUT_CHOICE, 'moments', true),
      'chats',
      'moments',
      true,
    )
    expect(listHiddenEntries(hidden).length).toBeGreaterThan(0)
    withoutCommunity(() => {
      const entries = listHiddenEntries(hidden)
      expect(entries.some((entry) => (entry.kind === 'bar' ? entry.item : entry.blockId) === 'moments')).toBe(false)
    })
  })
})

describe('custom bar switches', () => {
  const side: BarItemId[] = ['chats', 'money', 'lunko', 'moments', 'menu']

  it('shows Menu pinned on the side as on and locked, so four switches never read as 5/5', () => {
    const chosen: BarItemId[] = ['chats', 'money', 'lunko', 'moments']
    expect(customBarSwitch('menu', { chosen, drawn: side, walletOnly: false })).toEqual({
      chosen: false,
      locked: true,
      onBar: true,
    })
    expect(side.length).toBe(TOKENS.layout.maxBarItems)
  })

  it('takes no new item once the drawn bar is full, and keeps Chats on', () => {
    const chosen: BarItemId[] = ['chats', 'money', 'lunko', 'moments']
    expect(customBarSwitch('saved', { chosen, drawn: side, walletOnly: false }).locked).toBe(true)
    expect(customBarSwitch('chats', { chosen, drawn: side, walletOnly: false }).locked).toBe(true)
    expect(customBarSwitch('money', { chosen, drawn: side, walletOnly: false })).toEqual({
      chosen: true,
      locked: false,
      onBar: true,
    })
  })

  it('lets an item join while the drawn bar has room', () => {
    const chosen: BarItemId[] = ['chats', 'money', 'menu']
    expect(customBarSwitch('saved', { chosen, drawn: chosen, walletOnly: false })).toEqual({
      chosen: false,
      locked: false,
      onBar: false,
    })
  })
})
