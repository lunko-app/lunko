import { Chip } from 'heroui-native/chip'

import { DEVICE_TOOLS } from '@/core/config'
import { useAppCluster } from '@/features/cluster/data-access/cluster-provider'
import { ClusterUiSelect } from '@/features/cluster/ui/cluster-ui-select'

/**
 * Header badge of the Money tab. A build for other people only names the mode ("Practice money");
 * switching networks is a device check tool and appears only with the Tools tab.
 */
export function ClusterUiMoneyMode() {
  const { cluster } = useAppCluster()
  if (DEVICE_TOOLS) {
    return <ClusterUiSelect contentWidth={280} triggerClassName="min-w-36 rounded-xl px-3 py-2" />
  }
  if (cluster.id !== 'solana:devnet') return null
  return (
    <Chip color="accent" size="sm" variant="soft">
      Practice money
    </Chip>
  )
}
