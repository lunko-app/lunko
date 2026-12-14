import { atom } from 'nanostores'

// True while the app lock covers the screen. A sheet is a window of its own and would stand above the lock,
// so every sheet waits hidden under it and comes back, unchanged, once the person has unlocked.

export const $screenLocked = atom(false)
