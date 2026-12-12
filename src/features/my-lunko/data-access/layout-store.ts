import { useStore } from '@nanostores/react'
import { atom } from 'nanostores'
import { useMemo } from 'react'
import { createMMKV } from 'react-native-mmkv'

import { $features, useFeatures } from '@/features/my-lunko/data-access/features-store'
import { chatsInMenuWithCounter } from '@/features/my-lunko/util/features'
import {
  type BarItemId,
  type BarPlacement,
  type ChatDeckView,
  DEFAULT_LAYOUT_CHOICE,
  isSecondarySection,
  type LayoutChoice,
  type LayoutPreset,
  parseLayoutChoice,
  resolveBarState,
  type ResolvedBarState,
  type SecondarySection,
  type SectionPlace,
} from '@/features/my-lunko/util/layout'
import { TOKENS } from '@/ui/tokens.generated'

// Local-only layout & section placement persistence for "My LUNKO" (P-14 (4), P-21).
// Never sent to Lunko Edge or peers.

const storage = createMMKV({ id: 'lunko-layout' })
const STORE_KEY = 'layout'
const MAKE_YOURS_DISMISSED_KEY = 'make-yours-dismissed'
const FIRST_REPLY_SEEN_KEY = 'first-reply-seen'

export const $layoutChoice = atom<LayoutChoice>(parseLayoutChoice(storage.getString?.(STORE_KEY)))
export const $chatDeckView = atom<ChatDeckView>('all')
export const $makeYoursDismissed = atom<boolean>(storage.getBoolean?.(MAKE_YOURS_DISMISSED_KEY) === true)
export const $firstReplySeen = atom<boolean>(storage.getBoolean?.(FIRST_REPLY_SEEN_KEY) === true)

function save(next: LayoutChoice) {
  $layoutChoice.set(next)
  storage.set?.(STORE_KEY, JSON.stringify(next))
}

export function getLayoutChoice(): LayoutChoice {
  return $layoutChoice.get()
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
        // Replace the last non-core secondary item if full, otherwise ignore if all 5 slots are core/filled.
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
  save({
    ...DEFAULT_LAYOUT_CHOICE,
    barOrder: [...DEFAULT_LAYOUT_CHOICE.barOrder],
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

export function useResolvedBar(): ResolvedBarState {
  const features = useFeatures()
  const choice = useLayoutChoice()
  return useMemo(() => resolveBarState(features, choice), [choice, features])
}
