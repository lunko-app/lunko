import { Redirect } from 'expo-router'

import { useDeveloperMode } from '@/features/dev/dev-mode'
import { SettingsFeatureCluster } from '@/features/settings/settings-feature-cluster'

export default function SettingsCluster() {
  const developerMode = useDeveloperMode()
  // A device check tool: it opens only in developer mode, and a build for people has no such route (B-09).
  if (!developerMode) return <Redirect href="/settings" />
  return <SettingsFeatureCluster />
}
