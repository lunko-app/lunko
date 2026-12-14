import { useEffect, useState } from 'react'

import { readSavedPhoto } from '@/adapters/saved-storage/local-saved-storage'

// A saved photo, decrypted into memory to be shown. The last few stay in memory while the app runs, so scrolling
// back does not decrypt them again; none is ever written to disk in the clear.

const KEPT = 12
const kept = new Map<string, string>()

function remember(uri: string, shown: string): void {
  kept.delete(uri)
  kept.set(uri, shown)
  while (kept.size > KEPT) {
    const oldest = kept.keys().next()
    if (oldest.done) break
    kept.delete(oldest.value)
  }
}

/** A wipe of the phone: the photos shown in this run go from memory too. */
export function forgetShownSavedPhotos(): void {
  kept.clear()
}

/** The photo's source for an image: undefined while it opens, null when it cannot be opened. */
export function useSavedPhoto(uri: string): string | null | undefined {
  const [opened, setOpened] = useState<{ uri: string; source: string | null } | null>(null)
  useEffect(() => {
    if (kept.has(uri)) return
    let live = true
    readSavedPhoto(uri)
      .then((source) => {
        if (source) remember(uri, source)
        if (live) setOpened({ source, uri })
      })
      .catch(() => {
        if (live) setOpened({ source: null, uri })
      })
    return () => {
      live = false
    }
  }, [uri])
  const ready = kept.get(uri)
  if (ready) return ready
  return opened?.uri === uri ? opened.source : undefined
}
