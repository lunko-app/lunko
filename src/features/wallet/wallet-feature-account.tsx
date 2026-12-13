import Ionicons from '@expo/vector-icons/Ionicons'
import { Account } from '@/adapters/wallet'
import { Button } from 'heroui-native/button'
import { Card } from 'heroui-native/card'
import { Chip } from 'heroui-native/chip'
import { useToast } from 'heroui-native/toast'
import { useState } from 'react'
import { Pressable, View } from 'react-native'

import { useTheme } from '@/features/shell/data-access/use-theme'
import { ShellUiInfo } from '@/features/shell/ui/shell-ui-info'
import { useWalletLink } from '@/features/wallet/data-access/use-wallet-link'
import { formatError } from '@/features/wallet/util/format-error'
import { isWalletClosedByPerson } from '@/features/wallet/util/wallet-errors'

const WALLET_TOAST_ID = 'wallet-account'

export function WalletFeatureAccount({ account, disconnect }: { account: Account; disconnect: () => Promise<void> }) {
  const label = account.label ?? 'Mobile wallet'
  const { tintColor } = useTheme()
  const { toast } = useToast()
  const [isDisconnecting, setIsDisconnecting] = useState(false)
  const { badge, handle, identity, link, linked } = useWalletLink()
  const isLinked = linked?.address === account.address
  // The badge and the `.skr` name come from Edge, which checks them on mainnet for the linked wallet.
  const seeker = isLinked ? identity.data : undefined

  function showProblem(label: string, description: string, variant: 'danger' | 'warning' = 'danger') {
    toast.show({ description, id: WALLET_TOAST_ID, label, placement: 'bottom', variant })
  }

  async function handleDisconnect() {
    if (isDisconnecting) return
    setIsDisconnecting(true)
    try {
      toast.hide(WALLET_TOAST_ID)
      await disconnect()
    } catch (error) {
      // The toast gets a plain sentence; the technical reason goes to the device log of a development build only.
      if (__DEV__) console.warn('Wallet disconnect failed:', formatError(error))
      showProblem('Could not disconnect the wallet', 'Please try again in a moment.')
    } finally {
      setIsDisconnecting(false)
    }
  }

  function handleLink() {
    toast.hide(WALLET_TOAST_ID)
    link.mutate(undefined, {
      onError: (error) => {
        if (isWalletClosedByPerson(error)) {
          showProblem(
            'Wallet not linked',
            'The wallet closed before it signed. Try again when you are ready.',
            'warning',
          )
          return
        }
        if (__DEV__) console.warn('Wallet link failed:', formatError(error))
        showProblem('Could not link the wallet', 'Please try again in a moment.')
      },
    })
  }

  function handleBadge(show: boolean) {
    toast.hide(WALLET_TOAST_ID)
    badge.mutate(show, {
      onError: (error) => {
        if (__DEV__) console.warn('Seeker badge failed:', formatError(error))
        showProblem('Could not check the badge', 'Please try again in a moment.')
      },
      onSuccess: (result) => {
        if (result.status === 'no_token') {
          showProblem(
            'No Seeker Genesis Token',
            'This wallet does not hold one, so there is no badge to show.',
            'warning',
          )
        } else if (result.status === 'token_in_use') {
          showProblem('Badge already in use', 'This Genesis Token already shows a badge on another account.', 'warning')
        }
      },
    })
  }

  const description =
    isLinked && handle ? [seeker?.skr, `Linked to @${handle}`].filter(Boolean).join(' · ') : 'Connected'

  return (
    <Card className="gap-3 p-5">
      <View className="flex-row items-center gap-2">
        <Ionicons color={tintColor} name="wallet-outline" size={22} />
        <Card.Title className="flex-1 text-xl font-bold">{label}</Card.Title>
        {/* The address is not shown on the screen: it waits under (i), ready to copy. */}
        <ShellUiInfo
          accessibilityLabel="Wallet address"
          body="Money sent to you arrives at this address."
          rows={[{ label: 'Address', value: account.address }]}
          title="Your wallet"
        />
        <Pressable
          accessibilityLabel="Disconnect wallet"
          accessibilityRole="button"
          className="items-center justify-center rounded-full"
          disabled={isDisconnecting}
          onPress={() => void handleDisconnect()}
        >
          <Ionicons color={tintColor} name="power" size={18} />
        </Pressable>
      </View>
      <Card.Description className="leading-relaxed">{description}</Card.Description>

      {handle && !isLinked ? (
        <View className="flex-row items-center gap-2">
          <Button className="flex-1" isDisabled={link.isPending} size="sm" variant="secondary" onPress={handleLink}>
            <Button.Label>{link.isPending ? 'Waiting for the wallet…' : `Link to @${handle}`}</Button.Label>
          </Button>
          <ShellUiInfo
            accessibilityLabel="About linking the wallet"
            body="The wallet signs once. People who pay your requests then see that this address belongs to you."
            title="Link your wallet"
          />
        </View>
      ) : null}

      {isLinked ? (
        seeker?.seeker ? (
          <View className="flex-row items-center gap-3">
            {/* Shown only after the person's own tap and Edge's check of the Genesis Token. */}
            <Chip className="self-start" color="success" size="sm" variant="soft">
              Seeker
            </Chip>
            <Pressable
              accessibilityLabel="Hide the Seeker badge"
              accessibilityRole="button"
              disabled={badge.isPending}
              onPress={() => handleBadge(false)}
            >
              <Card.Description className="text-sm">Hide</Card.Description>
            </Pressable>
          </View>
        ) : (
          <View className="flex-row items-center gap-2">
            <Button
              className="flex-1"
              isDisabled={badge.isPending || identity.isPending}
              size="sm"
              variant="tertiary"
              onPress={() => handleBadge(true)}
            >
              <Button.Label>{badge.isPending ? 'Checking…' : 'Show Seeker badge'}</Button.Label>
            </Button>
            <ShellUiInfo
              accessibilityLabel="About the Seeker badge"
              body="LUNKO checks the Seeker Genesis Token in this wallet and shows the badge next to your name. You can hide it at any time."
              title="Seeker badge"
            />
          </View>
        )
      ) : null}
    </Card>
  )
}
