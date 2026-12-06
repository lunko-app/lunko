import { atom } from 'nanostores'

// The build for people has no developer mode (owner rule B-09). Metro picks this file over
// dev-mode.ts when LUNKO_DEVICE_TOOLS=0 (metro.config.js).

export const $developerMode = atom<boolean>(false)

export function setDeveloperMode(_on: boolean): void {
  // Nothing to turn on.
}

export function useDeveloperMode(): boolean {
  return false
}
