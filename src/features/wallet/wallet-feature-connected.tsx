import Ionicons from '@expo/vector-icons/Ionicons'
import type { Account, useMobileWallet } from '@/adapters/wallet'
import { Link } from 'expo-router'
import { Button } from 'heroui-native/button'
import { View } from 'react-native'

import { useTheme } from '@/features/shell/data-access/use-theme'
import { WalletFeatureAccount } from '@/features/wallet/wallet-feature-account'
import { formatError } from '@/features/wallet/util/format-error'
import { WalletFeatureBalance } from '@/features/wallet/wallet-feature-balance'

export function WalletFeatureConnected({
  account,
  wallet,
}: {
  account: Account
  wallet: ReturnType<typeof useMobileWallet>
}) {
  const { tintColor } = useTheme()

  // Disconnecting also revokes the app's access inside the wallet (F5). If the wallet cannot be
  // reached or the person closes it, the app still forgets the connection on this phone.
  async function disconnect() {
    try {
      await wallet.connectAnd(async (session) => {
        // The session object is the whole wallet API; the library types it by the authorize half only.
        await wallet.deauthorizeSession(session as unknown as Parameters<typeof wallet.deauthorizeSession>[0])
      })
    } catch (error) {
      if (__DEV__) console.warn('Wallet did not revoke access:', formatError(error))
    }
    await wallet.disconnect()
  }

  return (
    <View className="gap-6">
      <WalletFeatureAccount account={account} disconnect={disconnect} />
      <WalletFeatureBalance account={account} />
      <Link asChild href="./activity">
        <Button variant="outline">
          <View className="flex-row items-center justify-center gap-2">
            <Ionicons color={tintColor} name="time-outline" size={18} />
            <Button.Label>Activity</Button.Label>
          </View>
        </Button>
      </Link>
    </View>
  )
}
