import { useStore } from '@nanostores/react'
import { atom } from 'nanostores'
import { createMMKV } from 'react-native-mmkv'

import { DEVICE_TOOLS } from '@/core/config'

// Developer mode: the device check screens (Tools tab, network switch, share check) stay hidden
// until a tester turns them on with seven quick taps on the version line in Settings, so the app a
// person sees has no technical screens (owner rule B-09). It is off by default and remembered on
// this phone. A build for people has no developer mode at all: Metro resolves dev-mode.people.ts
// there (metro.config.js).

const storage = createMMKV({ id: 'lunko-dev' })
const KEY = 'developer-mode'

export const $developerMode = atom<boolean>(DEVICE_TOOLS && storage.getBoolean(KEY) === true)

export function setDeveloperMode(on: boolean): void {
  if (!DEVICE_TOOLS) return
  storage.set(KEY, on)
  $developerMode.set(on)
}

export function useDeveloperMode(): boolean {
  return useStore($developerMode)
}
