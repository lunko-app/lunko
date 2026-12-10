import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { AppIdentity } from '@wallet-ui/react-native-kit'
import { MobileWalletProvider } from '@wallet-ui/react-native-kit'
import { HeroUINativeProvider } from 'heroui-native/provider'
import { View } from 'react-native'
import { GestureHandlerRootView } from 'react-native-gesture-handler'
import type { PropsWithChildren, ReactNode } from 'react'

import { IDENTITY_URI } from '@/core/config'
import { ClusterProvider, useAppCluster } from '@/features/cluster/data-access/cluster-provider'
import { createClusterProps } from '@/features/cluster/data-access/create-cluster-props'
import { settleOnChosenMoney } from '@/features/cluster/data-access/practice-choice'
import { $developerMode } from '@/features/dev/dev-mode'
import { ShellUiThemeStatusBar } from '@/features/shell/ui/shell-ui-theme-status-bar'

// Wallets end the session when the identity uri is a custom scheme, so it is always https. The icon
// path is relative to the uri: the wallet's sheet shows LUNKO's mark from lunko.app.
const identity: AppIdentity = { icon: 'brand/lunko-apple-touch-icon-180.png', name: 'LUNKO', uri: IDENTITY_URI }
const queryClient = new QueryClient()
const clusterConfig = createClusterProps()
// Outside developer mode the app runs on the money the person chose: real money (H-04) unless they
// turned Practice money on in the Menu (S-15). A network picked in developer mode does not stay
// behind once it is turned off (B-09).
settleOnChosenMoney(clusterConfig.store.resetClusters, $developerMode.get())

export function AppProviders({ children }: { children: ReactNode }) {
  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <HeroUINativeProvider config={{ devInfo: { stylingPrinciples: false } }}>
        <QueryClientProvider client={queryClient}>
          <ClusterProvider store={clusterConfig.store}>
            <AppWalletProviders>{children}</AppWalletProviders>
          </ClusterProvider>
        </QueryClientProvider>
      </HeroUINativeProvider>
    </GestureHandlerRootView>
  )
}

function AppWalletProviders({ children }: PropsWithChildren) {
  const { cluster } = useAppCluster()

  return (
    <MobileWalletProvider cluster={cluster} identity={identity}>
      <View className="flex-1 bg-white dark:bg-black">
        {children}
        <ShellUiThemeStatusBar />
      </View>
    </MobileWalletProvider>
  )
}
