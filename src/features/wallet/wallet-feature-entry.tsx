import { useMobileWallet } from '@/adapters/wallet'
import { useToast } from 'heroui-native/toast'

import { ShellUiPage } from '@/features/shell/ui/shell-ui-page'
import { useWalletLink, WalletLinkUnfinished } from '@/features/wallet/data-access/use-wallet-link'
import { WalletUiConnectButton } from '@/features/wallet/ui/wallet-ui-connect-button'
import { formatError } from '@/features/wallet/util/format-error'
import { WalletFeatureConnected } from '@/features/wallet/wallet-feature-connected'

const WALLET_LINK_TOAST_ID = 'wallet-link-unfinished'

export function WalletFeatureEntry() {
  const wallet = useMobileWallet()
  const { account, connect } = wallet
  const { handle, link } = useWalletLink()
  const { toast } = useToast()

  // With a @name, one wallet visit connects and links: the wallet approves and signs Edge's sign-in.
  async function connectAndLink() {
    if (!handle) return connect()
    try {
      await link.mutateAsync()
    } catch (error) {
      if (!(error instanceof WalletLinkUnfinished)) throw error
      if (__DEV__) console.warn('Wallet link unfinished:', formatError(error.cause))
      // Edge did not answer before the wallet opened: connect without the link, and offer it again later.
      if (error.stage === 'challenge') await connect()
      toast.show({
        description: 'Linking it to your name did not finish. Try again from the wallet card.',
        id: WALLET_LINK_TOAST_ID,
        label: 'Wallet connected',
        placement: 'bottom',
        variant: 'warning',
      })
    }
  }

  return (
    <ShellUiPage>
      {account ? (
        <WalletFeatureConnected account={account} wallet={wallet} />
      ) : (
        <WalletUiConnectButton connect={connectAndLink} size="lg">
          Connect Wallet
        </WalletUiConnectButton>
      )}
    </ShellUiPage>
  )
}
