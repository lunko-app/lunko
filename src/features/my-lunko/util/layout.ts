import { BUILD_FLAGS } from '@/core/build-flags'
import { BAR_MODES, type BarMode } from '@/features/my-lunko/util/bar-fold'
import {
  chatsInMenuWithCounter,
  effectiveBarTabs,
  type FeatureKey,
  type Features,
} from '@/features/my-lunko/util/features'
import { TOKENS } from '@/ui/tokens.generated'

// Unified navigation bar, screen blocks & rearrange model for "My LUNKO". One deterministic pure model resolves what
// sits
// on the bar, where the bar sits, whether Menu moves to the 3-line header button, whether Chats move to
// Menu with an unread badge ("Wallet only"), where secondary sections appear, and the order &
// hidden state of blocks on Chats, Money and Lunko.

export type BarPlacement = 'bottom' | 'island' | 'top' | 'side'
export type LayoutPreset = BarPlacement | 'custom'
export type SecondarySection = 'market' | 'moments' | 'channels' | 'rooms' | 'saved'
export type SectionPlace = 'default' | 'bar' | 'menu'
export type BarItemId = 'chats' | 'money' | 'lunko' | 'menu' | SecondarySection
export type HideableBarItemId = Exclude<BarItemId, 'chats'>
export type ChatFilterId = 'all' | 'personal' | 'groups' | 'channels' | 'rooms'
export type ChatDeckView = ChatFilterId | 'saved' | 'moments'

export type RearrangeScreenId = 'chats' | 'money' | 'lunko'
export type ChatsBlockId = 'moments' | 'filters' | 'saved'
export type MoneyBlockId = 'funds' | 'quick' | 'market' | 'activity'
export type LunkoBlockId = 'lens' | 'hints'

export const BAR_PLACEMENTS: readonly BarPlacement[] = ['bottom', 'island', 'top', 'side']
export const LAYOUT_PRESETS: readonly LayoutPreset[] = ['bottom', 'island', 'top', 'side', 'custom']
export const SECONDARY_SECTIONS: readonly SecondarySection[] = ['market', 'moments', 'channels', 'rooms', 'saved']
export const SECTION_PLACES: readonly SectionPlace[] = ['default', 'bar', 'menu']
const ALL_CHAT_FILTERS: readonly ChatFilterId[] = ['all', 'personal', 'groups', 'channels', 'rooms']

/** Moments, channels and rooms belong to the community preview: a build without it shows none of them. */
const COMMUNITY_ITEMS: ReadonlySet<string> = new Set(['moments', 'channels', 'rooms'])
/** Chat filters that list community spaces only. */
const COMMUNITY_FILTERS: ReadonlySet<string> = new Set(['groups', 'channels', 'rooms'])

/** Whether this build carries the community preview (spaces, channels, rooms, Moments). */
export function communityInBuild(): boolean {
  return BUILD_FLAGS.community === true
}

/** Whether a chats view (a filter, Moments) shows only community spaces. */
export function isCommunityChatView(view: string): boolean {
  return COMMUNITY_FILTERS.has(view) || view === 'moments'
}

/** The chat filters this build offers: without the community preview only All and Personal stay. */
export function chatFilterIds(): readonly ChatFilterId[] {
  return communityInBuild() ? ALL_CHAT_FILTERS : ALL_CHAT_FILTERS.filter((id) => !COMMUNITY_FILTERS.has(id))
}

/** The chat filters of this build. The flag is fixed per build, so it is read once here. */
export const CHAT_FILTERS: readonly ChatFilterId[] = chatFilterIds()

export const DEFAULT_CHATS_BLOCKS: readonly ChatsBlockId[] = Object.freeze(['moments', 'filters', 'saved'])
export const HIDEABLE_CHATS_BLOCKS: readonly ChatsBlockId[] = Object.freeze(['moments', 'filters'])
export const DEFAULT_MONEY_BLOCKS: readonly MoneyBlockId[] = Object.freeze(['funds', 'quick', 'market', 'activity'])
export const HIDEABLE_MONEY_BLOCKS: readonly MoneyBlockId[] = Object.freeze(['quick', 'market', 'activity'])
export const DEFAULT_LUNKO_BLOCKS: readonly LunkoBlockId[] = Object.freeze(['lens', 'hints'])
export const HIDEABLE_LUNKO_BLOCKS: readonly LunkoBlockId[] = Object.freeze(['hints'])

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

export interface ScreenBlocksState {
  readonly chatsOrder: readonly ChatsBlockId[]
  readonly chatsHidden: readonly ChatsBlockId[]
  readonly moneyOrder: readonly MoneyBlockId[]
  readonly moneyHidden: readonly MoneyBlockId[]
  readonly lunkoOrder: readonly LunkoBlockId[]
  readonly lunkoHidden: readonly LunkoBlockId[]
}

export const DEFAULT_SCREEN_BLOCKS: ScreenBlocksState = Object.freeze({
  chatsHidden: Object.freeze([]),
  chatsOrder: DEFAULT_CHATS_BLOCKS,
  lunkoHidden: Object.freeze([]),
  lunkoOrder: DEFAULT_LUNKO_BLOCKS,
  moneyHidden: Object.freeze([]),
  moneyOrder: DEFAULT_MONEY_BLOCKS,
})

export interface LayoutChoice {
  preset: LayoutPreset
  placement: BarPlacement
  barOrder: readonly BarItemId[]
  showLabels: boolean
  swipeTabs: boolean
  sectionPlaces: Readonly<Record<SecondarySection, SectionPlace>>
  /** Bar items hidden via on-screen Rearrange (`chats` can never be hidden here). */
  hiddenBarItems?: readonly HideableBarItemId[]
  /** Screen block order & hidden blocks on Chats, Money and Lunko. */
  blocks?: ScreenBlocksState
  /** «Always» keeps the bar on screen; «Hides» folds it into a handle on its own edge (every placement, Custom too). */
  barMode?: BarMode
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
  barMode: 'always',
  barOrder: DEFAULT_BAR_ORDER,
  blocks: DEFAULT_SCREEN_BLOCKS,
  hiddenBarItems: Object.freeze([]),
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
  if (COMMUNITY_ITEMS.has(item) && !communityInBuild()) return false
  return ITEM_REQUIREMENTS[item].every((key) => features[key])
}

export function isSecondarySection(item: BarItemId): item is SecondarySection {
  return (SECONDARY_SECTIONS as readonly string[]).includes(item)
}

function normalizeOrder<T extends string>(raw: unknown, defaults: readonly T[]): readonly T[] {
  const seen = new Set<T>()
  if (Array.isArray(raw)) {
    for (const item of raw) {
      if ((defaults as readonly unknown[]).includes(item)) seen.add(item as T)
    }
  }
  for (const item of defaults) seen.add(item)
  return [...seen]
}

function normalizeHidden<T extends string>(raw: unknown, allowed: readonly T[]): readonly T[] {
  const seen = new Set<T>()
  if (Array.isArray(raw)) {
    for (const item of raw) {
      if ((allowed as readonly unknown[]).includes(item)) seen.add(item as T)
    }
  }
  return [...seen]
}

/** Normalizes screen block order and structurally prevents hiding `funds`, `saved` or `lens`. */
export function normalizeScreenBlocks(raw?: Partial<ScreenBlocksState> | null): ScreenBlocksState {
  return {
    chatsHidden: normalizeHidden(raw?.chatsHidden, HIDEABLE_CHATS_BLOCKS),
    chatsOrder: normalizeOrder(raw?.chatsOrder, DEFAULT_CHATS_BLOCKS),
    lunkoHidden: normalizeHidden(raw?.lunkoHidden, HIDEABLE_LUNKO_BLOCKS),
    lunkoOrder: normalizeOrder(raw?.lunkoOrder, DEFAULT_LUNKO_BLOCKS),
    moneyHidden: normalizeHidden(raw?.moneyHidden, HIDEABLE_MONEY_BLOCKS),
    moneyOrder: normalizeOrder(raw?.moneyOrder, DEFAULT_MONEY_BLOCKS),
  }
}

export function normalizeHiddenBarItems(raw?: unknown): readonly HideableBarItemId[] {
  const hideable = ALL_BAR_ITEMS.filter((id): id is HideableBarItemId => id !== 'chats')
  return normalizeHidden(raw, hideable)
}

export function canHideScreenBlock(screen: RearrangeScreenId, blockId: string): boolean {
  if (screen === 'chats') return (HIDEABLE_CHATS_BLOCKS as readonly string[]).includes(blockId)
  if (screen === 'money') return (HIDEABLE_MONEY_BLOCKS as readonly string[]).includes(blockId)
  return (HIDEABLE_LUNKO_BLOCKS as readonly string[]).includes(blockId)
}

export interface ResolvedBarState {
  preset: LayoutPreset
  placement: BarPlacement
  /** Items drawn on the navigation bar itself (`top` puts Menu in the header, so `items` excludes `menu`). */
  items: readonly BarItemId[]
  /** True when only 2 items remain (e.g. Messenger only: Chats + Menu) on Bottom/Island, so the bar hides and Menu sits in the header. */
  barHidden: boolean
  /** True when the 3-line Menu button must appear in the top header (`top` placement, hidden 2-item bar, or Menu hidden from bar). */
  menuInHeader: boolean
  /** True in "Wallet only" mode: Chats move to Menu with an unread badge and 1-tap return. */
  chatsInMenu: boolean
  showLabels: boolean
  swipeTabs: boolean
  /** Chat filter chips sit inside the left side rail in `side`, or in a horizontal row above Chats otherwise. */
  filtersInSideRail: boolean
  /** «Hides» is chosen and there is a bar to fold (a bar hidden for two items stays hidden as before). */
  autoHide: boolean
  /** Enabled secondary sections assigned to Menu (`sectionPlaces[s] === 'menu'`). */
  menuSections: readonly SecondarySection[]
  /** Enabled secondary sections remaining in their default homes (`sectionPlaces[s] === 'default'`). */
  defaultSections: ReadonlySet<SecondarySection>
}

export function resolveBarState(features: Features, choice: LayoutChoice): ResolvedBarState {
  const placement: BarPlacement = choice.preset === 'custom' ? choice.placement : choice.preset
  const walletOnly = chatsInMenuWithCounter(features)
  const hiddenBar = new Set<BarItemId>(normalizeHiddenBarItems(choice.hiddenBarItems))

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
    candidateItems = [...effectiveBarTabs(features)].filter((item) => item === 'chats' || !hiddenBar.has(item))
    // Honour secondary sections explicitly promoted to the bar even on a ready placement, up to maxBarItems.
    for (const section of SECONDARY_SECTIONS) {
      if (
        choice.sectionPlaces[section] === 'bar' &&
        !hiddenBar.has(section) &&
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
      if (item !== 'chats' && hiddenBar.has(item)) return false
      if (isSecondarySection(item) && choice.sectionPlaces[item] === 'menu') return false
      return true
    })
    const deduped = [...new Set(filtered)]
    // Chats never leave the bar except in "Wallet only".
    if (!walletOnly && !deduped.includes('chats')) {
      deduped.unshift('chats')
    }
    if (deduped.length < TOKENS.layout.minBarItems && !deduped.includes('menu') && !hiddenBar.has('menu')) {
      deduped.push('menu')
    }
    candidateItems = deduped.slice(0, TOKENS.layout.maxBarItems)
    // Re-assert Chats inside the 5-item cap if slicing dropped it.
    if (!walletOnly && !candidateItems.includes('chats')) {
      candidateItems[0] = 'chats'
    }
  }

  // In `top`, Menu is always the 3-line icon in the top header.
  // In `side`, Menu is pinned at the bottom of the side rail unless explicitly hidden to the header.
  if (placement === 'side' && !candidateItems.includes('menu') && !hiddenBar.has('menu')) {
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
    autoHide: choice.barMode === 'autohide' && !barHidden,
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

// ---------------------------------------------------------------- pure Rearrange mutations

function moveArrayItem<T>(list: readonly T[], item: T, direction: -1 | 1): readonly T[] {
  const idx = list.indexOf(item)
  if (idx < 0) return list
  const target = idx + direction
  if (target < 0 || target >= list.length) return list
  const next = [...list]
  const [picked] = next.splice(idx, 1)
  next.splice(target, 0, picked)
  return next
}

export function moveBlockInChoice(
  choice: LayoutChoice,
  screen: RearrangeScreenId,
  blockId: ChatsBlockId | MoneyBlockId | LunkoBlockId,
  direction: -1 | 1,
): LayoutChoice {
  const blocks = normalizeScreenBlocks(choice.blocks)
  if (screen === 'chats') {
    const visible = blocks.chatsOrder.filter((id) => !blocks.chatsHidden.includes(id))
    const movedVisible = moveArrayItem(visible, blockId as ChatsBlockId, direction)
    if (movedVisible === visible) return choice
    const nextOrder = [...movedVisible, ...blocks.chatsOrder.filter((id) => blocks.chatsHidden.includes(id))]
    return { ...choice, blocks: { ...blocks, chatsOrder: nextOrder } }
  }
  if (screen === 'money') {
    const visible = blocks.moneyOrder.filter((id) => !blocks.moneyHidden.includes(id))
    const movedVisible = moveArrayItem(visible, blockId as MoneyBlockId, direction)
    if (movedVisible === visible) return choice
    const nextOrder = [...movedVisible, ...blocks.moneyOrder.filter((id) => blocks.moneyHidden.includes(id))]
    return { ...choice, blocks: { ...blocks, moneyOrder: nextOrder } }
  }
  const visible = blocks.lunkoOrder.filter((id) => !blocks.lunkoHidden.includes(id))
  const movedVisible = moveArrayItem(visible, blockId as LunkoBlockId, direction)
  if (movedVisible === visible) return choice
  const nextOrder = [...movedVisible, ...blocks.lunkoOrder.filter((id) => blocks.lunkoHidden.includes(id))]
  return { ...choice, blocks: { ...blocks, lunkoOrder: nextOrder } }
}

export function setBlockHiddenInChoice(
  choice: LayoutChoice,
  screen: RearrangeScreenId,
  blockId: ChatsBlockId | MoneyBlockId | LunkoBlockId,
  hidden: boolean,
): LayoutChoice {
  if (hidden && !canHideScreenBlock(screen, blockId)) return choice
  const blocks = normalizeScreenBlocks(choice.blocks)
  if (screen === 'chats') {
    const id = blockId as ChatsBlockId
    const nextHidden = hidden
      ? [...new Set([...blocks.chatsHidden, id])]
      : blocks.chatsHidden.filter((item) => item !== id)
    if (nextHidden.length === blocks.chatsHidden.length) return choice
    return { ...choice, blocks: { ...blocks, chatsHidden: nextHidden } }
  }
  if (screen === 'money') {
    const id = blockId as MoneyBlockId
    const nextHidden = hidden
      ? [...new Set([...blocks.moneyHidden, id])]
      : blocks.moneyHidden.filter((item) => item !== id)
    if (nextHidden.length === blocks.moneyHidden.length) return choice
    return { ...choice, blocks: { ...blocks, moneyHidden: nextHidden } }
  }
  const id = blockId as LunkoBlockId
  const nextHidden = hidden
    ? [...new Set([...blocks.lunkoHidden, id])]
    : blocks.lunkoHidden.filter((item) => item !== id)
  if (nextHidden.length === blocks.lunkoHidden.length) return choice
  return { ...choice, blocks: { ...blocks, lunkoHidden: nextHidden } }
}

export function moveBarItemInChoice(
  choice: LayoutChoice,
  features: Features,
  item: BarItemId,
  direction: -1 | 1,
): LayoutChoice {
  const resolved = resolveBarState(features, choice)
  const visible = [...resolved.items]
  const movedVisible = moveArrayItem(visible, item, direction)
  if (movedVisible === visible) return choice
  const rest = choice.barOrder.filter((id) => !movedVisible.includes(id))
  return {
    ...choice,
    barOrder: [...movedVisible, ...rest],
    placement: resolved.placement,
    preset: 'custom',
    showLabels: resolved.showLabels,
    swipeTabs: resolved.swipeTabs,
  }
}

export function setBarItemHiddenInChoice(choice: LayoutChoice, item: BarItemId, hidden: boolean): LayoutChoice {
  if (item === 'chats') return choice
  const id = item as HideableBarItemId
  const currentHidden = normalizeHiddenBarItems(choice.hiddenBarItems)
  const nextHidden = hidden ? [...new Set([...currentHidden, id])] : currentHidden.filter((entry) => entry !== id)
  if (nextHidden.length === currentHidden.length) return choice
  return {
    ...choice,
    hiddenBarItems: nextHidden,
  }
}

export function moveBarPlacementInChoice(choice: LayoutChoice, placement: BarPlacement): LayoutChoice {
  if (choice.preset === 'custom') {
    if (choice.placement === placement) return choice
    return { ...choice, placement }
  }
  if (choice.preset === placement && choice.placement === placement) return choice
  return {
    ...choice,
    placement,
    preset: placement,
    showLabels: placement === 'bottom' || placement === 'top',
    swipeTabs: placement === 'top',
  }
}

/** One-tap "Reset" in Rearrange mode returns the ready layout and restores all hidden blocks/items. */
export function resetRearrangeInChoice(choice: LayoutChoice): LayoutChoice {
  const targetPreset: BarPlacement = choice.placement
  return {
    // «Always · Hides» is chosen in Layout, not moved on the screen: Reset keeps it.
    barMode: choice.barMode ?? 'always',
    barOrder: [...DEFAULT_BAR_ORDER],
    blocks: {
      chatsHidden: [],
      chatsOrder: [...DEFAULT_CHATS_BLOCKS],
      lunkoHidden: [],
      lunkoOrder: [...DEFAULT_LUNKO_BLOCKS],
      moneyHidden: [],
      moneyOrder: [...DEFAULT_MONEY_BLOCKS],
    },
    hiddenBarItems: [],
    placement: targetPreset,
    preset: targetPreset,
    sectionPlaces: { ...DEFAULT_SECTION_PLACES },
    showLabels: targetPreset === 'bottom' || targetPreset === 'top',
    swipeTabs: targetPreset === 'top',
  }
}

export type HiddenLayoutEntry =
  | { readonly kind: 'bar'; readonly item: HideableBarItemId }
  | {
      readonly kind: 'block'
      readonly screen: RearrangeScreenId
      readonly blockId: ChatsBlockId | MoneyBlockId | LunkoBlockId
    }

export function listHiddenEntries(choice: LayoutChoice): readonly HiddenLayoutEntry[] {
  const entries: HiddenLayoutEntry[] = []
  // A build without the community preview offers nothing to restore for it.
  const community = communityInBuild()
  for (const item of normalizeHiddenBarItems(choice.hiddenBarItems)) {
    if (!community && COMMUNITY_ITEMS.has(item)) continue
    entries.push({ item, kind: 'bar' })
  }
  const blocks = normalizeScreenBlocks(choice.blocks)
  for (const blockId of blocks.chatsHidden) {
    if (!community && COMMUNITY_ITEMS.has(blockId)) continue
    entries.push({ blockId, kind: 'block', screen: 'chats' })
  }
  for (const blockId of blocks.moneyHidden) {
    entries.push({ blockId, kind: 'block', screen: 'money' })
  }
  for (const blockId of blocks.lunkoHidden) {
    entries.push({ blockId, kind: 'block', screen: 'lunko' })
  }
  return entries
}

export function restoreHiddenEntryInChoice(choice: LayoutChoice, entry: HiddenLayoutEntry): LayoutChoice {
  if (entry.kind === 'bar') {
    return setBarItemHiddenInChoice(choice, entry.item, false)
  }
  return setBlockHiddenInChoice(choice, entry.screen, entry.blockId, false)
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
    const hiddenBarItems = normalizeHiddenBarItems(saved.hiddenBarItems)
    const blocks = normalizeScreenBlocks(
      saved.blocks && typeof saved.blocks === 'object' ? (saved.blocks as Partial<ScreenBlocksState>) : undefined,
    )
    const barMode: BarMode = BAR_MODES.includes(saved.barMode as BarMode) ? (saved.barMode as BarMode) : 'always'

    return {
      barMode,
      barOrder,
      blocks,
      hiddenBarItems,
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

/**
 * One switch of the custom bar. `chosen` is what the person switched on, in order; `drawn` is the bar as it is drawn,
 * which can hold an item they did not choose: Chats stay, and on the side Menu is pinned. Such an item shows on and
 * locked, so the switches and the count above them tell the same story; a full drawn bar takes no new item.
 */
export function customBarSwitch(
  item: BarItemId,
  bar: { chosen: readonly BarItemId[]; drawn: readonly BarItemId[]; walletOnly: boolean },
): { chosen: boolean; locked: boolean; onBar: boolean } {
  const chosen = bar.chosen.includes(item)
  const pinned = !chosen && bar.drawn.includes(item)
  const onBar = chosen || pinned
  if (pinned) return { chosen, locked: true, onBar }
  if (!onBar) return { chosen, locked: bar.drawn.length >= TOKENS.layout.maxBarItems, onBar }
  const core = item === 'chats' && !bar.walletOnly
  return { chosen, locked: core || bar.chosen.length <= TOKENS.layout.minBarItems, onBar }
}
