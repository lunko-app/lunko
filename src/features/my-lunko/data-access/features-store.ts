import { useStore } from '@nanostores/react'
import { atom } from 'nanostores'
import { createMMKV } from 'react-native-mmkv'

import {
  ALL_ON,
  defaultLunkoPosition,
  type FeatureKey,
  type Features,
  type LunkoPosition,
  MODE_DEFINITIONS,
  type ModeName,
  MODES,
  parseFeatures,
  type StartTab,
} from '@/features/my-lunko/util/features'
import { TOKENS } from '@/ui/tokens.generated'

// "My LUNKO" (P-14, C-99, C-119): which features beyond the core this phone shows and how much of
// Lunko appears (`around` · `quiet` · `off`). The choice lives only on this device and never leaves
// it; everything is on at first launch, money too (C-76).

const storage = createMMKV({ id: 'lunko-features' })
const STORE_KEY = 'features'
const POSITION_KEY = 'lunko-position'
const LUNKO_POSITIONS: readonly LunkoPosition[] = TOKENS.customization.lunkoPositions

function readInitialPosition(features: Features): LunkoPosition {
  const saved = storage.getString?.(POSITION_KEY)
  if (saved && LUNKO_POSITIONS.includes(saved as LunkoPosition)) return saved as LunkoPosition
  return defaultLunkoPosition(features)
}

export const $features = atom<Features>(parseFeatures(storage.getString?.(STORE_KEY)))
export const $lunkoPosition = atom<LunkoPosition>(readInitialPosition($features.get()))

function save(next: Features) {
  $features.set(next)
  storage.set?.(STORE_KEY, JSON.stringify({ v: 1, ...next }))
}

function savePosition(position: LunkoPosition) {
  $lunkoPosition.set(position)
  storage.set?.(POSITION_KEY, position)
}

export function setFeature(key: FeatureKey, on: boolean) {
  const next = { ...$features.get(), [key]: on }
  save(next)
  if (key === 'helper') {
    savePosition(on ? 'around' : 'off')
  }
}

/** One tap sets a whole mode and its default Lunko presence; every switch can change afterwards (P-14 (8)). */
export function applyMode(mode: ModeName) {
  save({ ...$features.get(), ...MODES[mode] })
  savePosition(MODE_DEFINITIONS[mode].defaultLunkoPosition)
}

export function setLunkoPosition(position: LunkoPosition) {
  savePosition(position)
  const current = $features.get()
  const helper = position !== 'off'
  if (current.helper !== helper) {
    save({ ...current, helper })
  }
}

export function setStartTab(startTab: StartTab) {
  save({ ...$features.get(), startTab })
}

export function resetFeatures() {
  save({ ...ALL_ON })
  savePosition(TOKENS.customization.defaultLunkoPosition as LunkoPosition)
}

export function useFeatures(): Features {
  return useStore($features)
}

export function useLunkoPosition(): LunkoPosition {
  return useStore($lunkoPosition)
}
