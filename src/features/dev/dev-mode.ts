import { useStore } from '@nanostores/react'
import { atom } from 'nanostores'
import { openPhoneStore } from '@/adapters/storage/phone-store'

import { DEVICE_TOOLS } from '@/core/config'

// Developer mode: the device check screens (Tools tab, network switch) stay hidden
// until a tester turns them on with seven quick taps on the version line in Settings, so the app a
// person sees has no technical screens. It is off by default and remembered on
// this phone. A build for people has no developer mode at all: Metro resolves dev-mode.people.ts
// there (metro.config.js).

const storage = openPhoneStore('lunko-dev')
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
