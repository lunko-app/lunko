import { atom } from 'nanostores'

/**
 * True once the first screen of a cold start is drawn and the splash has gone. Work that screen does not
 * need waits for it: the messaging session, and the part of a long first screen below the fold.
 */
export const $firstScreenShown = atom(false)
