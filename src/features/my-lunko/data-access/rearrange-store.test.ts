import { beforeEach, describe, expect, it, jest } from '@jest/globals'

import { resetFeatures } from '@/features/my-lunko/data-access/features-store'
import {
  $layoutChoice,
  $rearrangeMode,
  $rearrangeUndoStack,
  enterRearrangeMode,
  exitRearrangeMode,
  hideRearrangeBarItem,
  hideScreenBlock,
  moveRearrangeBarItem,
  moveRearrangeBarPlacement,
  moveScreenBlock,
  resetLayout,
  resetRearrangeLayout,
  restoreHiddenEntry,
  setBarMode,
  undoRearrangeChange,
} from '@/features/my-lunko/data-access/layout-store'
import { listHiddenEntries, parseLayoutChoice } from '@/features/my-lunko/util/layout'
import { openPhoneStore } from '@/adapters/storage/phone-store'
import { isBarFolded, showBar } from '@/ui/bar-fold'

// The community preview is on for these tests; the build without it has its own tests.
jest.mock('@/core/build-flags', () => ({
  ...jest.requireActual<typeof import('@/core/build-flags')>('@/core/build-flags'),
  BUILD_FLAGS: { community: true },
}))

jest.mock('react-native-mmkv', () => {
  const memory = new Map<string, Map<string, string | boolean>>()
  return {
    createMMKV: ({ id }: { id: string }) => {
      if (!memory.has(id)) memory.set(id, new Map())
      const store = memory.get(id)!
      return {
        clearAll: () => store.clear(),
        getBoolean: (k: string) => (typeof store.get(k) === 'boolean' ? (store.get(k) as boolean) : undefined),
        getString: (k: string) => (typeof store.get(k) === 'string' ? (store.get(k) as string) : undefined),
        set: (k: string, v: string | boolean) => store.set(k, v),
      }
    },
  }
})

describe('On-screen Rearrange mode store — Undo, Hidden restore & Reset', () => {
  beforeEach(() => {
    resetFeatures()
    resetLayout()
  })

  it('tracks undo steps for block/bar changes, restores from Hidden, and resets in one tap', () => {
    expect($rearrangeMode.get()).toBe(false)
    enterRearrangeMode()
    expect($rearrangeMode.get()).toBe(true)
    expect($rearrangeUndoStack.get()).toHaveLength(0)

    // 1. Move "My funds" down below "Quick actions", try hiding "My funds" (must be refused!)
    moveScreenBlock('money', 'funds', 1)
    expect($layoutChoice.get().blocks?.moneyOrder).toEqual(['quick', 'funds', 'market', 'activity'])
    expect($rearrangeUndoStack.get()).toHaveLength(1)

    hideScreenBlock('money', 'funds')
    expect($layoutChoice.get().blocks?.moneyHidden).toEqual([])
    expect($rearrangeUndoStack.get()).toHaveLength(1)

    // 2. Hide "Market" on Money and "Moments" on Chats
    hideScreenBlock('money', 'market')
    hideScreenBlock('chats', 'moments')
    expect($rearrangeUndoStack.get()).toHaveLength(3)
    expect(listHiddenEntries($layoutChoice.get())).toHaveLength(2)

    // 3. Undo last change -> "Moments" comes back immediately
    undoRearrangeChange()
    expect($rearrangeUndoStack.get()).toHaveLength(2)
    expect($layoutChoice.get().blocks?.chatsHidden).toEqual([])
    expect($layoutChoice.get().blocks?.moneyHidden).toEqual(['market'])

    // 4. Move bar to Island, reorder Lunko earlier, and attempt hiding Chats (must be refused!)
    moveRearrangeBarPlacement('island')
    moveRearrangeBarItem('lunko', -1)
    hideRearrangeBarItem('chats')
    expect($layoutChoice.get().placement).toBe('island')
    expect($layoutChoice.get().hiddenBarItems).toEqual([])

    // 5. Restore "Market" from Hidden in 1 tap
    const hidden = listHiddenEntries($layoutChoice.get())
    expect(hidden).toEqual([{ blockId: 'market', kind: 'block', screen: 'money' }])
    restoreHiddenEntry(hidden[0]!)
    expect(listHiddenEntries($layoutChoice.get())).toHaveLength(0)

    // 6. Hide Lunko hints, then Reset returns ready layout (and even Reset is undoable!)
    hideScreenBlock('lunko', 'hints')
    expect(listHiddenEntries($layoutChoice.get())).toHaveLength(1)
    resetRearrangeLayout()
    expect(listHiddenEntries($layoutChoice.get())).toHaveLength(0)
    expect($layoutChoice.get().blocks?.moneyOrder).toEqual(['funds', 'quick', 'market', 'activity'])
    expect($layoutChoice.get().preset).toBe('island')

    undoRearrangeChange()
    expect(listHiddenEntries($layoutChoice.get())).toHaveLength(1)

    exitRearrangeMode()
    expect($rearrangeMode.get()).toBe(false)
    expect($rearrangeUndoStack.get()).toHaveLength(0)
  })
})

describe('Layout › Bar: «Always · Hides» on the phone', () => {
  const phoneStore = openPhoneStore('lunko-layout')

  beforeEach(() => {
    resetFeatures()
    resetLayout()
  })

  it('keeps the choice on the phone, folds the bar at once, and «Reset all» brings «Always» back', () => {
    showBar()
    expect($layoutChoice.get().barMode).toBe('always')
    setBarMode('autohide')
    expect($layoutChoice.get().barMode).toBe('autohide')
    expect(parseLayoutChoice(phoneStore.getString('layout')).barMode).toBe('autohide')
    expect(isBarFolded()).toBe(true)

    // Choosing it again changes nothing; «Always» is kept the same way.
    showBar()
    setBarMode('autohide')
    expect(isBarFolded()).toBe(false)
    setBarMode('always')
    expect(parseLayoutChoice(phoneStore.getString('layout')).barMode).toBe('always')

    setBarMode('autohide')
    resetLayout()
    expect($layoutChoice.get().barMode).toBe('always')
  })

  it('is not moved by Rearrange: its Reset and its Undo leave «Hides» on', () => {
    setBarMode('autohide')
    enterRearrangeMode()
    moveRearrangeBarPlacement('top')
    resetRearrangeLayout()
    expect($layoutChoice.get().barMode).toBe('autohide')
    undoRearrangeChange()
    undoRearrangeChange()
    expect($layoutChoice.get().barMode).toBe('autohide')
    exitRearrangeMode()
  })
})
