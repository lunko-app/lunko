import { useRouter } from 'expo-router'
import { useShareIntentContext } from 'expo-share-intent'
import { useEffect } from 'react'

import { $shareReceivedAt } from '@/features/share/data-access/share-timing'

/** Opens the share screen when another app shares text, a link or a picture with LUNKO. */
export function ShareFeatureListener() {
  const router = useRouter()
  const { hasShareIntent } = useShareIntentContext()

  useEffect(() => {
    if (!hasShareIntent) return
    $shareReceivedAt.set(performance.now())
    // withAnchor keeps the Tools list under the share screen, so back leads to it.
    router.navigate('/tools/share', { withAnchor: true })
  }, [hasShareIntent, router])

  return null
}
