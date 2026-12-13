import { Redirect, useLocalSearchParams } from 'expo-router'

import { BUILD_FLAGS } from '@/core/build-flags'
import { SpaceFeatureScreen } from '@/features/spaces/space-feature-screen'

export default function SpaceRoute() {
  const { id } = useLocalSearchParams<{ id?: string }>()
  // Spaces are the community preview: a build without it sends any link here back to the chats.
  if (!BUILD_FLAGS.community) return <Redirect href="/chats" />
  return <SpaceFeatureScreen spaceId={(Array.isArray(id) ? id[0] : id) ?? ''} />
}
