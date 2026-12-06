import { atom } from 'nanostores'

/** A text or a link another app shared with LUNKO, waiting for the Lens to read it once. */
export interface LensShare {
  text: string
  /** performance.now() when the share reached the app. */
  receivedAt: number
}

export const $lensShare = atom<LensShare | null>(null)

/** What a share carries for the Lens: the whole shared text, or the link alone when that is all that came. */
export function sharedText(share: { text?: string | null; webUrl?: string | null }): string {
  return share.text?.trim() || share.webUrl?.trim() || ''
}
