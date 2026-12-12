import { useLocalSearchParams } from 'expo-router'

import { SpaceFeatureScreen } from '@/features/spaces/space-feature-screen'

export default function SpaceRoute() {
  const { id } = useLocalSearchParams<{ id?: string }>()
  return <SpaceFeatureScreen spaceId={(Array.isArray(id) ? id[0] : id) ?? ''} />
}
