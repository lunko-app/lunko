import { Redirect } from 'expo-router'

import { BUILD_FLAGS } from '@/core/build-flags'
import { NewSpaceScreen } from '@/features/spaces/new-space-screen'

export default function NewSpaceRoute() {
  // Creating a space is part of the community preview: a build without it goes back to the chats.
  if (!BUILD_FLAGS.community) return <Redirect href="/chats" />
  return <NewSpaceScreen />
}
