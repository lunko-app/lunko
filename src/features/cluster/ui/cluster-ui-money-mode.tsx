import { Chip } from 'heroui-native/chip'
import { View } from 'react-native'

import { useAppCluster } from '@/features/cluster/data-access/cluster-provider'
import { DevNetworkSelect } from '@/features/dev/dev-gate'
import { useDeveloperMode } from '@/features/dev/dev-mode'
import { ShellUiInfo } from '@/features/shell/ui/shell-ui-info'

/** The Money header: which kind of money this is. Only developer mode can switch the network (B-09). */
export function ClusterUiMoneyMode() {
  const { cluster } = useAppCluster()
  const developerMode = useDeveloperMode()

  if (developerMode) {
    return <DevNetworkSelect contentWidth={280} triggerClassName="min-w-36 rounded-xl px-3 py-2" />
  }
  if (cluster.id !== 'solana:devnet') return null
  return (
    <View className="flex-row items-center gap-1.5">
      <Chip color="accent" size="sm" variant="soft">
        Practice money
      </Chip>
      <ShellUiInfo
        accessibilityLabel="What is practice money?"
        body="Practice money has no real value. Use it to try sending, requesting and paying without any risk."
        title="Practice money"
      />
    </View>
  )
}
