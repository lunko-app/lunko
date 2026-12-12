import { beforeEach, describe, expect, it, jest } from '@jest/globals'

import {
  $features,
  $lunkoPosition,
  applyMode,
  resetFeatures,
  setFeature,
  setLunkoPosition,
} from '@/features/my-lunko/data-access/features-store'

jest.mock('react-native-mmkv', () => {
  const memory = new Map<string, Map<string, string>>()
  return {
    createMMKV: ({ id }: { id: string }) => {
      if (!memory.has(id)) memory.set(id, new Map())
      const store = memory.get(id)!
      return {
        clearAll: () => store.clear(),
        getString: (k: string) => store.get(k),
        set: (k: string, v: string) => store.set(k, v),
      }
    },
  }
})

describe('Lunko 3 positions — Around · Quiet · Without Lunko (T-177, C-99)', () => {
  beforeEach(() => {
    resetFeatures()
  })

  it('starts in Around with all features on', () => {
    expect($lunkoPosition.get()).toBe('around')
    expect($features.get().helper).toBe(true)
    expect($features.get().lens).toBe(true)
  })

  it('syncs Lunko position with ready modes and allows overriding independently', () => {
    applyMode('wallet')
    expect($lunkoPosition.get()).toBe('quiet')
    expect($features.get().money).toBe(true)

    applyMode('messenger')
    expect($lunkoPosition.get()).toBe('off')
    expect($features.get().helper).toBe(false)

    applyMode('market')
    expect($lunkoPosition.get()).toBe('around')

    // Person picks Quiet or Without Lunko directly without losing Lens
    setLunkoPosition('quiet')
    expect($lunkoPosition.get()).toBe('quiet')
    expect($features.get().lens).toBe(true)
    expect($features.get().helper).toBe(true)

    setLunkoPosition('off')
    expect($lunkoPosition.get()).toBe('off')
    expect($features.get().lens).toBe(true)
    expect($features.get().helper).toBe(false)

    // Turning helper switch back on restores Around
    setFeature('helper', true)
    expect($lunkoPosition.get()).toBe('around')
  })
})
