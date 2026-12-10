import { describe, expect, it, jest } from '@jest/globals'

import { chosenClusterId, readPracticeChoice, savePracticeChoice } from '@/features/cluster/data-access/practice-choice'

// babel-jest hoists this mock above the imports: one in-memory store per MMKV id.
jest.mock('react-native-mmkv', () => {
  const stores = new Map<string, Map<string, unknown>>()
  return {
    createMMKV: ({ id }: { id: string }) => {
      const values = stores.get(id) ?? new Map<string, unknown>()
      stores.set(id, values)
      return {
        getBoolean: (key: string) => values.get(key) as boolean | undefined,
        set: (key: string, value: unknown) => values.set(key, value),
      }
    },
  }
})

// S-15 (H-04): real money unless the person turned Practice money on in the Menu; the choice is
// kept on this phone and the app starts on it.

describe('practice choice', () => {
  it('starts a person on real money until they choose practice money', () => {
    expect(readPracticeChoice()).toBe(false)
    expect(chosenClusterId()).toBe('solana:mainnet')
  })

  it('keeps the person’s choice and starts on it', () => {
    savePracticeChoice(true)
    expect(readPracticeChoice()).toBe(true)
    expect(chosenClusterId()).toBe('solana:devnet')
    savePracticeChoice(false)
    expect(chosenClusterId()).toBe('solana:mainnet')
  })
})
