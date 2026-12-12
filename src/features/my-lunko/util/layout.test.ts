import { describe, expect, it } from '@jest/globals'

import { ALL_ON, MODES } from '@/features/my-lunko/util/features'
import {
  BAR_PLACEMENTS,
  DEFAULT_LAYOUT_CHOICE,
  type LayoutChoice,
  parseLayoutChoice,
  resolveBarState,
} from '@/features/my-lunko/util/layout'

describe('My LUNKO Unified Bar, 4 Placements, Custom Layout & Wallet-only Mode (T-175, C-119)', () => {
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

  it('hides a 2-item bar in Messenger only mode on Bottom/Island and exposes Menu in the header (MY_LUNKO §60)', () => {
    const bottom = resolveBarState(MODES.messenger, { ...DEFAULT_LAYOUT_CHOICE, placement: 'bottom', preset: 'bottom' })
    expect(bottom.barHidden).toBe(true)
    expect(bottom.menuInHeader).toBe(true)

    const island = resolveBarState(MODES.messenger, { ...DEFAULT_LAYOUT_CHOICE, placement: 'island', preset: 'island' })
    expect(island.barHidden).toBe(true)
    expect(island.menuInHeader).toBe(true)
  })

  it('moves Chats to Menu with counter in Wallet only mode (C-119) across all 4 placements', () => {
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
})
