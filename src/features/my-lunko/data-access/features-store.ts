import { useStore } from '@nanostores/react'
import { atom } from 'nanostores'
import { createMMKV } from 'react-native-mmkv'

import {
  parseFeatures,
  type FeatureKey,
  type Features,
  type ModeName,
  MODES,
  type StartTab,
} from '@/features/my-lunko/util/features'

// "My LUNKO" (P-14): which features beyond the core this phone shows. The choice lives only on
// this device and never leaves it; everything is on at first launch, money too (C-76).

const storage = createMMKV({ id: 'lunko-features' })
const STORE_KEY = 'features'

export const $features = atom<Features>(parseFeatures(storage.getString(STORE_KEY)))

function save(next: Features) {
  $features.set(next)
  storage.set(STORE_KEY, JSON.stringify({ v: 1, ...next }))
}

export function setFeature(key: FeatureKey, on: boolean) {
  save({ ...$features.get(), [key]: on })
}

/** One tap sets a whole mode; every switch can change on its own afterwards (P-14 (8)). */
export function applyMode(mode: ModeName) {
  save({ ...$features.get(), ...MODES[mode] })
}

export function setStartTab(startTab: StartTab) {
  save({ ...$features.get(), startTab })
}

export function useFeatures(): Features {
  return useStore($features)
}
