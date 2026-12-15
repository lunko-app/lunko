import { useStore } from '@nanostores/react'
import { atom } from 'nanostores'
import { useMemo } from 'react'
import { openPhoneStore } from '@/adapters/storage/phone-store'

import { $features, useFeatures } from '@/features/my-lunko/data-access/features-store'
import type { BarMode } from '@/features/my-lunko/util/bar-fold'
import { chatsInMenuWithCounter } from '@/features/my-lunko/util/features'
import {
  type BarItemId,
  type BarPlacement,
  type ChatDeckView,
  type ChatsBlockId,
  DEFAULT_LAYOUT_CHOICE,
  DEFAULT_SCREEN_BLOCKS,
  type HiddenLayoutEntry,
  isSecondarySection,
  type LayoutChoice,
  type LayoutPreset,
  listHiddenEntries,
  type LunkoBlockId,
  type MoneyBlockId,
  moveBarItemInChoice,
  moveBarPlacementInChoice,
  moveBlockInChoice,
  normalizeScreenBlocks,
  parseLayoutChoice,
  type RearrangeScreenId,
  resetRearrangeInChoice,
  resolveBarState,
  type ResolvedBarState,
  restoreHiddenEntryInChoice,
  type ScreenBlocksState,
  type SecondarySection,
  type SectionPlace,
  setBarItemHiddenInChoice,
  setBlockHiddenInChoice,
} from '@/features/my-lunko/util/layout'
import { foldBar } from '@/ui/bar-fold'
import { TOKENS } from '@/ui/tokens.generated'

// Local-only layout, section placement & on-screen Rearrange persistence for "My LUNKO".
// Never sent to Lunko Edge or peers.

const storage = openPhoneStore('lunko-layout')
const STORE_KEY = 'layout'
const MAKE_YOURS_DISMISSED_KEY = 'make-yours-dismissed'
const FIRST_REPLY_SEEN_KEY = 'first-reply-seen'
const MAX_UNDO_STEPS = 25

export const $layoutChoice = atom<LayoutChoice>(parseLayoutChoice(storage.getString?.(STORE_KEY)))
export const $chatDeckView = atom<ChatDeckView>('all')
export const $makeYoursDismissed = atom<boolean>(storage.getBoolean?.(MAKE_YOURS_DISMISSED_KEY) === true)
export const $firstReplySeen = atom<boolean>(storage.getBoolean?.(FIRST_REPLY_SEEN_KEY) === true)
export const $rearrangeMode = atom<boolean>(false)
export const $rearrangeUndoStack = atom<readonly LayoutChoice[]>([])

function save(next: LayoutChoice) {
  $layoutChoice.set(next)
  storage.set?.(STORE_KEY, JSON.stringify(next))
}

export function getLayoutChoice(): LayoutChoice {
  return $layoutChoice.get()
}

export function enterRearrangeMode() {
  $rearrangeUndoStack.set([])
  $rearrangeMode.set(true)
}

export function exitRearrangeMode() {
  $rearrangeMode.set(false)
  $rearrangeUndoStack.set([])
}

function applyWithUndo(updater: (current: LayoutChoice) => LayoutChoice) {
  const current = $layoutChoice.get()
  const next = updater(current)
  if (next === current || JSON.stringify(next) === JSON.stringify(current)) return
  const stack = $rearrangeUndoStack.get()
  $rearrangeUndoStack.set([...stack.slice(-(MAX_UNDO_STEPS - 1)), current])
  save(next)
}

export function undoRearrangeChange() {
  const stack = $rearrangeUndoStack.get()
  if (stack.length === 0) return
  const previous = stack[stack.length - 1]
  $rearrangeUndoStack.set(stack.slice(0, -1))
  if (previous) save(previous)
}

export function resetRearrangeLayout() {
  applyWithUndo(resetRearrangeInChoice)
}

export function moveScreenBlock(
  screen: RearrangeScreenId,
  blockId: ChatsBlockId | MoneyBlockId | LunkoBlockId,
  direction: -1 | 1,
) {
  applyWithUndo((current) => moveBlockInChoice(current, screen, blockId, direction))
}

export function hideScreenBlock(screen: RearrangeScreenId, blockId: ChatsBlockId | MoneyBlockId | LunkoBlockId) {
  applyWithUndo((current) => setBlockHiddenInChoice(current, screen, blockId, true))
}

export function moveRearrangeBarItem(item: BarItemId, direction: -1 | 1) {
  applyWithUndo((current) => moveBarItemInChoice(current, $features.get(), item, direction))
}

export function hideRearrangeBarItem(item: BarItemId) {
  applyWithUndo((current) => setBarItemHiddenInChoice(current, item, true))
}

export function moveRearrangeBarPlacement(placement: BarPlacement) {
  applyWithUndo((current) => moveBarPlacementInChoice(current, placement))
}

export function restoreHiddenEntry(entry: HiddenLayoutEntry) {
  if ($rearrangeMode.get()) {
    applyWithUndo((current) => restoreHiddenEntryInChoice(current, entry))
    return
  }
  const current = $layoutChoice.get()
  const next = restoreHiddenEntryInChoice(current, entry)
  if (next !== current) save(next)
}

export function setLayoutPreset(preset: LayoutPreset) {
  const current = $layoutChoice.get()
  if (preset === 'custom') {
    save({ ...current, preset: 'custom' })
    return
  }
  save({
    ...current,
    placement: preset,
    preset,
    showLabels: preset === 'bottom' || preset === 'top',
    swipeTabs: preset === 'top',
  })
}

/** Layout › Bar: «Always» or «Hides». «Hides» takes effect at once: the bar comes back folded into its handle. */
export function setBarMode(mode: BarMode) {
  const current = $layoutChoice.get()
  if ((current.barMode ?? 'always') === mode) return
  save({ ...current, barMode: mode })
  if (mode === 'autohide') foldBar()
}

export function setCustomPlacement(placement: BarPlacement) {
  save({ ...$layoutChoice.get(), placement, preset: 'custom' })
}

export function setCustomLabels(showLabels: boolean) {
  save({ ...$layoutChoice.get(), preset: 'custom', showLabels })
}

export function setCustomSwipe(swipeTabs: boolean) {
  save({ ...$layoutChoice.get(), preset: 'custom', swipeTabs })
}

export function toggleCustomBarItem(item: BarItemId) {
  const current = $layoutChoice.get()
  const walletOnly = chatsInMenuWithCounter($features.get())
  if (item === 'chats' && !walletOnly) return

  const present = current.barOrder.includes(item)
  let nextOrder: BarItemId[]
  const nextPlaces = { ...current.sectionPlaces }
  const nextHiddenBar = (current.hiddenBarItems ?? []).filter((id) => id !== item)

  if (present) {
    if (current.barOrder.length <= TOKENS.layout.minBarItems) return
    nextOrder = current.barOrder.filter((id) => id !== item)
    if (isSecondarySection(item) && nextPlaces[item] === 'bar') {
      nextPlaces[item] = 'default'
    }
  } else {
    if (current.barOrder.length >= TOKENS.layout.maxBarItems) return
    const menuIndex = current.barOrder.indexOf('menu')
    nextOrder = [...current.barOrder]
    if (menuIndex >= 0 && item !== 'menu') {
      nextOrder.splice(menuIndex, 0, item)
    } else {
      nextOrder.push(item)
    }
    if (isSecondarySection(item)) {
      nextPlaces[item] = 'bar'
    }
  }

  save({
    ...current,
    barOrder: nextOrder,
    hiddenBarItems: nextHiddenBar,
    preset: 'custom',
    sectionPlaces: nextPlaces,
  })
}

export function moveCustomBarItem(item: BarItemId, direction: -1 | 1) {
  const current = $layoutChoice.get()
  const idx = current.barOrder.indexOf(item)
  if (idx < 0) return
  const target = idx + direction
  if (target < 0 || target >= current.barOrder.length) return
  const nextOrder = [...current.barOrder]
  const [moved] = nextOrder.splice(idx, 1)
  nextOrder.splice(target, 0, moved)
  save({ ...current, barOrder: nextOrder, preset: 'custom' })
}

export function setSectionPlace(section: SecondarySection, place: SectionPlace) {
  const current = $layoutChoice.get()
  const nextPlaces = { ...current.sectionPlaces, [section]: place }
  let nextOrder = [...current.barOrder]

  if (place === 'bar') {
    if (!nextOrder.includes(section)) {
      if (nextOrder.length >= TOKENS.layout.maxBarItems) {
        const removableIdx = [...nextOrder]
          .reverse()
          .findIndex((id) => id !== 'chats' && id !== 'menu' && isSecondarySection(id))
        if (removableIdx >= 0) {
          const actualIdx = nextOrder.length - 1 - removableIdx
          const removed = nextOrder[actualIdx] as SecondarySection
          nextPlaces[removed] = 'default'
          nextOrder.splice(actualIdx, 1, section)
        } else {
          return
        }
      } else {
        const menuIdx = nextOrder.indexOf('menu')
        if (menuIdx >= 0) nextOrder.splice(menuIdx, 0, section)
        else nextOrder.push(section)
      }
    }
  } else {
    nextOrder = nextOrder.filter((id) => id !== section)
  }

  save({
    ...current,
    barOrder: nextOrder,
    sectionPlaces: nextPlaces,
  })
}

export function resetLayout() {
  $rearrangeMode.set(false)
  $rearrangeUndoStack.set([])
  save({
    ...DEFAULT_LAYOUT_CHOICE,
    barOrder: [...DEFAULT_LAYOUT_CHOICE.barOrder],
    blocks: {
      chatsHidden: [],
      chatsOrder: [...DEFAULT_SCREEN_BLOCKS.chatsOrder],
      lunkoHidden: [],
      lunkoOrder: [...DEFAULT_SCREEN_BLOCKS.lunkoOrder],
      moneyHidden: [],
      moneyOrder: [...DEFAULT_SCREEN_BLOCKS.moneyOrder],
    },
    hiddenBarItems: [],
    sectionPlaces: { ...DEFAULT_LAYOUT_CHOICE.sectionPlaces },
  })
  $chatDeckView.set('all')
}

export function setChatDeckView(view: ChatDeckView) {
  $chatDeckView.set(view)
}

export function useChatDeckView(): ChatDeckView {
  return useStore($chatDeckView)
}

export function markFirstChatReplySeen() {
  if ($firstReplySeen.get()) return
  $firstReplySeen.set(true)
  storage.set?.(FIRST_REPLY_SEEN_KEY, true)
}

export function dismissMakeLunkoYours() {
  $makeYoursDismissed.set(true)
  storage.set?.(MAKE_YOURS_DISMISSED_KEY, true)
}

export function useShowMakeLunkoYours(): boolean {
  const seen = useStore($firstReplySeen)
  const dismissed = useStore($makeYoursDismissed)
  return seen && !dismissed
}

export function useLayoutChoice(): LayoutChoice {
  return useStore($layoutChoice)
}

export function useScreenBlocks(): ScreenBlocksState {
  const choice = useLayoutChoice()
  return useMemo(() => normalizeScreenBlocks(choice.blocks), [choice.blocks])
}

export function useHiddenLayoutEntries(): readonly HiddenLayoutEntry[] {
  const choice = useLayoutChoice()
  return useMemo(() => listHiddenEntries(choice), [choice])
}

export function useRearrangeMode(): boolean {
  return useStore($rearrangeMode)
}

export function useCanUndoRearrange(): boolean {
  return useStore($rearrangeUndoStack).length > 0
}

export function useResolvedBar(): ResolvedBarState {
  const features = useFeatures()
  const choice = useLayoutChoice()
  return useMemo(() => resolveBarState(features, choice), [choice, features])
}
