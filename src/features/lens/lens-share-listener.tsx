import { useRouter } from 'expo-router'
import { useShareIntentContext } from 'expo-share-intent'
import { useEffect } from 'react'

import { $lensShare, sharedText } from '@/features/lens/data-access/lens-share'

/**
 * Opens the Lens when another app shares a text or a link with LUNKO (UX_FLOWS F-04). The share is
 * taken once and cleared, so it never opens twice; only the phone reads it.
 */
export function LensShareListener() {
  const router = useRouter()
  const { hasShareIntent, resetShareIntent, shareIntent } = useShareIntentContext()

  useEffect(() => {
    if (!hasShareIntent) return
    $lensShare.set({ receivedAt: performance.now(), text: sharedText(shareIntent) })
    resetShareIntent()
    router.navigate('/lunko')
  }, [hasShareIntent, resetShareIntent, router, shareIntent])

  return null
}
