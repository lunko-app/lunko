import { Redirect } from 'expo-router'

import { DEVICE_TOOLS } from '@/core/config'
import { SettingsFeatureCluster } from '@/features/settings/settings-feature-cluster'

export default function SettingsCluster() {
  // A device check tool: a build for other people has no network switch.
  if (!DEVICE_TOOLS) return <Redirect href="/settings" />
  return <SettingsFeatureCluster />
}
