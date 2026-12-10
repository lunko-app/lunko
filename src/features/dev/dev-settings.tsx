import { useToast } from 'heroui-native/toast'
import type { PropsWithChildren } from 'react'
import { useRef } from 'react'
import { Pressable } from 'react-native'

import { useAppCluster } from '@/features/cluster/data-access/cluster-provider'
import { settleOnChosenMoney } from '@/features/cluster/data-access/practice-choice'
import { $developerMode, setDeveloperMode, useDeveloperMode } from '@/features/dev/dev-mode'
import { countSecretTap, type TapState } from '@/features/dev/dev-secret-taps'
import { SettingsUiLink } from '@/features/settings/ui/settings-ui-link'

/** Seven quick taps on what it wraps (the version line in Settings) turn developer mode on or off. */
export function DevSecretTaps({ children }: PropsWithChildren) {
  const taps = useRef<TapState>({ count: 0, firstAt: 0 })
  const { resetClusters } = useAppCluster()
  const { toast } = useToast()

  function handlePress() {
    const result = countSecretTap(taps.current, Date.now())
    taps.current = result.state
    if (!result.done) return
    const on = !$developerMode.get()
    setDeveloperMode(on)
    // Leaving developer mode puts the app back the way people see it, on the money they chose.
    settleOnChosenMoney(resetClusters, on)
    toast.show({ label: on ? 'Developer mode is on' : 'Developer mode is off', placement: 'bottom' })
  }

  return <Pressable onPress={handlePress}>{children}</Pressable>
}

/** The Settings links that only developer mode shows. */
export function DevSettingsLinks() {
  const developerMode = useDeveloperMode()
  if (!developerMode) return null
  return (
    <SettingsUiLink
      description="Which network the app and the wallet use."
      href="/settings/cluster"
      icon="server-outline"
      title="Network"
    />
  )
}
