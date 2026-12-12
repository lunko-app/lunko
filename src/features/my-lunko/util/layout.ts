import {
  chatsInMenuWithCounter,
  effectiveBarTabs,
  type FeatureKey,
  type Features,
} from '@/features/my-lunko/util/features'
import { TOKENS } from '@/ui/tokens.generated'

// Unified navigation bar & layout model for "My LUNKO" (MY_LUNKO §§41–65; DECISIONS P-03, P-14,
// P-21, C-97, C-98, C-119). One deterministic pure function resolves what sits on the bar, where
// the bar sits, whether Menu moves to the 3-line header button, whether Chats move to Menu with an
// unread badge ("Wallet only", C-119), and where secondary sections appear.

export type BarPlacement = 'bottom' | 'island' | 'top' | 'side'
export type LayoutPreset = BarPlacement | 'custom'
export type SecondarySection = 'market' | 'moments' | 'channels' | 'rooms' | 'saved'
export type SectionPlace = 'default' | 'bar' | 'menu'
export type BarItemId = 'chats' | 'money' | 'lunko' | 'menu' | SecondarySection
export type ChatFilterId = 'all' | 'personal' | 'groups' | 'channels' | 'rooms'
export type ChatDeckView = ChatFilterId | 'saved' | 'moments'

export const BAR_PLACEMENTS: readonly BarPlacement[] = ['bottom', 'island', 'top', 'side']
export const LAYOUT_PRESETS: readonly LayoutPreset[] = ['bottom', 'island', 'top', 'side', 'custom']
export const SECONDARY_SECTIONS: readonly SecondarySection[] = ['market', 'moments', 'channels', 'rooms', 'saved']
export const SECTION_PLACES: readonly SectionPlace[] = ['default', 'bar', 'menu']
export const CHAT_FILTERS: readonly ChatFilterId[] = ['all', 'personal', 'groups', 'channels', 'rooms']

export const ALL_BAR_ITEMS: readonly BarItemId[] = [
  'chats',
  'money',
  'lunko',
  'market',
  'moments',
  'channels',
  'rooms',
  'saved',
  'menu',
]

export interface LayoutChoice {
  preset: LayoutPreset
  placement: BarPlacement
  barOrder: readonly BarItemId[]
  showLabels: boolean
  swipeTabs: boolean
  sectionPlaces: Readonly<Record<SecondarySection, SectionPlace>>
}

export const DEFAULT_SECTION_PLACES: Readonly<Record<SecondarySection, SectionPlace>> = Object.freeze({
  channels: 'default',
  market: 'default',
  moments: 'default',
  rooms: 'default',
  saved: 'default',
})

export const DEFAULT_BAR_ORDER: readonly BarItemId[] = Object.freeze(['chats', 'money', 'lunko', 'menu'])

export const DEFAULT_LAYOUT_CHOICE: LayoutChoice = Object.freeze({
  barOrder: DEFAULT_BAR_ORDER,
  placement: 'bottom',
  preset: 'bottom',
  sectionPlaces: DEFAULT_SECTION_PLACES,
  showLabels: true,
  swipeTabs: false,
})

const ITEM_REQUIREMENTS: Readonly<Record<BarItemId, readonly FeatureKey[]>> = {
  channels: [],
  chats: [],
  lunko: ['lens'],
  market: ['money', 'lens'],
  menu: [],
  moments: [],
  money: ['money'],
  rooms: [],
  saved: [],
}

export function isBarItemAvailable(item: BarItemId, features: Features): boolean {
  return ITEM_REQUIREMENTS[item].every((key) => features[key])
}

export function isSecondarySection(item: BarItemId): item is SecondarySection {
  return (SECONDARY_SECTIONS as readonly string[]).includes(item)
}

export interface ResolvedBarState {
  preset: LayoutPreset
  placement: BarPlacement
  /** Items drawn on the navigation bar itself (`top` puts Menu in the header, so `items` excludes `menu`). */
  items: readonly BarItemId[]
  /** True when only 2 items remain (e.g. Messenger only: Chats + Menu) on Bottom/Island, so the bar hides and Menu sits in the header (MY_LUNKO §60). */
  barHidden: boolean
  /** True when the 3-line Menu button must appear in the top header (`top` placement, hidden 2-item bar, or Custom without Menu on bar). */
  menuInHeader: boolean
  /** True in "Wallet only" mode (C-119): Chats move to Menu with an unread badge and 1-tap return. */
  chatsInMenu: boolean
  showLabels: boolean
  swipeTabs: boolean
  /** Chat filter chips sit inside the left side rail in `side`, or in a horizontal row above Chats otherwise (MY_LUNKO §57). */
  filtersInSideRail: boolean
  /** Enabled secondary sections assigned to Menu (`sectionPlaces[s] === 'menu'`). */
  menuSections: readonly SecondarySection[]
  /** Enabled secondary sections remaining in their default homes (`sectionPlaces[s] === 'default'`). */
  defaultSections: ReadonlySet<SecondarySection>
}

export function resolveBarState(features: Features, choice: LayoutChoice): ResolvedBarState {
  const placement: BarPlacement = choice.preset === 'custom' ? choice.placement : choice.preset
  const walletOnly = chatsInMenuWithCounter(features)

  const menuSections = SECONDARY_SECTIONS.filter(
    (section) => choice.sectionPlaces[section] === 'menu' && isBarItemAvailable(section, features),
  )
  const defaultSections = new Set<SecondarySection>(
    SECONDARY_SECTIONS.filter(
      (section) => choice.sectionPlaces[section] === 'default' && isBarItemAvailable(section, features),
    ),
  )

  let candidateItems: BarItemId[]
  if (choice.preset !== 'custom') {
    candidateItems = [...effectiveBarTabs(features)]
    // Honour secondary sections explicitly promoted to the bar even on a ready placement, up to maxBarItems.
    for (const section of SECONDARY_SECTIONS) {
      if (
        choice.sectionPlaces[section] === 'bar' &&
        isBarItemAvailable(section, features) &&
        !candidateItems.includes(section) &&
        candidateItems.length < TOKENS.layout.maxBarItems
      ) {
        const menuIdx = candidateItems.indexOf('menu')
        if (menuIdx >= 0) candidateItems.splice(menuIdx, 0, section)
        else candidateItems.push(section)
      }
    }
  } else {
    const filtered = choice.barOrder.filter((item) => {
      if (!isBarItemAvailable(item, features)) return false
      if (item === 'chats' && walletOnly) return false
      if (isSecondarySection(item) && choice.sectionPlaces[item] === 'menu') return false
      return true
    })
    const deduped = [...new Set(filtered)]
    // Chats never leave the bar except in "Wallet only" (MY_LUNKO §59).
    if (!walletOnly && !deduped.includes('chats')) {
      deduped.unshift('chats')
    }
    if (deduped.length < TOKENS.layout.minBarItems && !deduped.includes('menu')) {
      deduped.push('menu')
    }
    candidateItems = deduped.slice(0, TOKENS.layout.maxBarItems)
    // Re-assert Chats inside the 5-item cap if slicing dropped it.
    if (!walletOnly && !candidateItems.includes('chats')) {
      candidateItems[0] = 'chats'
    }
  }

  // In `top`, Menu is always the 3-line icon in the top header (MY_LUNKO §48).
  // In `side`, Menu is always pinned at the bottom of the side rail (MY_LUNKO §49).
  if (placement === 'side' && !candidateItems.includes('menu')) {
    if (candidateItems.length >= TOKENS.layout.maxBarItems) {
      candidateItems = [...candidateItems.slice(0, TOKENS.layout.maxBarItems - 1), 'menu']
    } else {
      candidateItems = [...candidateItems, 'menu']
    }
  }

  const twoItemMessengerCollapse =
    (placement === 'bottom' || placement === 'island') &&
    candidateItems.length === 2 &&
    candidateItems.includes('chats') &&
    candidateItems.includes('menu')

  const items: BarItemId[] = placement === 'top' ? candidateItems.filter((item) => item !== 'menu') : candidateItems

  const barHidden = twoItemMessengerCollapse || items.length === 0
  const menuOnVisibleBar = !barHidden && items.includes('menu')
  const menuInHeader = !menuOnVisibleBar

  const showLabels =
    placement === 'island'
      ? false
      : placement === 'top'
        ? true
        : choice.preset === 'custom'
          ? choice.showLabels
          : placement === 'bottom'

  const swipeTabs = choice.preset === 'custom' ? choice.swipeTabs : placement === 'top'

  return {
    barHidden,
    chatsInMenu: walletOnly,
    defaultSections,
    filtersInSideRail: placement === 'side' && !barHidden,
    items,
    menuInHeader,
    menuSections,
    placement,
    preset: choice.preset,
    showLabels,
    swipeTabs,
  }
}

export function parseLayoutChoice(raw: string | undefined): LayoutChoice {
  if (!raw) return { ...DEFAULT_LAYOUT_CHOICE }
  try {
    const saved = JSON.parse(raw) as Partial<Record<keyof LayoutChoice, unknown>>
    const preset: LayoutPreset = LAYOUT_PRESETS.includes(saved.preset as LayoutPreset)
      ? (saved.preset as LayoutPreset)
      : 'bottom'
    const placement: BarPlacement = BAR_PLACEMENTS.includes(saved.placement as BarPlacement)
      ? (saved.placement as BarPlacement)
      : preset === 'custom'
        ? 'bottom'
        : preset
    const rawOrder = Array.isArray(saved.barOrder)
      ? saved.barOrder.filter((id): id is BarItemId => ALL_BAR_ITEMS.includes(id as BarItemId))
      : []
    const barOrder = rawOrder.length > 0 ? [...new Set(rawOrder)] : [...DEFAULT_BAR_ORDER]
    const showLabels = typeof saved.showLabels === 'boolean' ? saved.showLabels : true
    const swipeTabs = typeof saved.swipeTabs === 'boolean' ? saved.swipeTabs : placement === 'top'
    const rawPlaces =
      saved.sectionPlaces && typeof saved.sectionPlaces === 'object'
        ? (saved.sectionPlaces as Partial<Record<SecondarySection, unknown>>)
        : {}
    const sectionPlaces = Object.fromEntries(
      SECONDARY_SECTIONS.map((sec) => [
        sec,
        SECTION_PLACES.includes(rawPlaces[sec] as SectionPlace) ? (rawPlaces[sec] as SectionPlace) : 'default',
      ]),
    ) as Record<SecondarySection, SectionPlace>

    return {
      barOrder,
      placement,
      preset,
      sectionPlaces,
      showLabels,
      swipeTabs,
    }
  } catch {
    return { ...DEFAULT_LAYOUT_CHOICE }
  }
}
