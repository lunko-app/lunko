import Ionicons from '@expo/vector-icons/Ionicons'
import { getExplorerUrl, useMobileWallet } from '@wallet-ui/react-native-kit'
import type { Account } from '@wallet-ui/react-native-kit'
import { Button } from 'heroui-native/button'
import { Card } from 'heroui-native/card'
import { Chip } from 'heroui-native/chip'
import { Text, View } from 'react-native'

import { useAppCluster } from '@/features/cluster/data-access/cluster-provider'
import { useTheme } from '@/features/shell/data-access/use-theme'
import { ShellUiInfo } from '@/features/shell/ui/shell-ui-info'
import { ShellUiNotice } from '@/features/shell/ui/shell-ui-notice'
import { ShellUiPage } from '@/features/shell/ui/shell-ui-page'
import { useGetTransactionSignatures } from '@/features/wallet/data-access/use-get-transaction-signatures'
import { WalletUiConnectButton } from '@/features/wallet/ui/wallet-ui-connect-button'
import { formatError } from '@/features/wallet/util/format-error'

type WalletActivityGroup = {
  dateKey: string
  title: string
  transactions: WalletActivityTransaction[]
}

type WalletActivityTransaction = NonNullable<ReturnType<typeof useGetTransactionSignatures>['data']>[number]

const dateFormatter = new Intl.DateTimeFormat(undefined, {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
})

const timeFormatter = new Intl.DateTimeFormat(undefined, {
  hour: 'numeric',
  minute: '2-digit',
})

function formatDate(blockTime: WalletActivityTransaction['blockTime']) {
  if (blockTime === null) {
    return 'Unknown date'
  }

  return dateFormatter.format(new Date(Number(blockTime) * 1000))
}

function formatTime(blockTime: WalletActivityTransaction['blockTime']) {
  if (blockTime === null) {
    return 'Time unknown'
  }

  return timeFormatter.format(new Date(Number(blockTime) * 1000))
}

function getDateKey(blockTime: WalletActivityTransaction['blockTime']) {
  if (blockTime === null) {
    return 'unknown'
  }

  // The heading shows the reader's local date, so the group key must be local too: a UTC key splits
  // one local day in two (a transfer at 01:10 in Kyiv is still the previous day in UTC).
  const date = new Date(Number(blockTime) * 1000)
  return `${date.getFullYear()}-${date.getMonth() + 1}-${date.getDate()}`
}

function groupTransactionsByDate(transactions: readonly WalletActivityTransaction[]) {
  return transactions.reduce<WalletActivityGroup[]>((groups, transaction) => {
    const dateKey = getDateKey(transaction.blockTime)
    const lastGroup = groups[groups.length - 1]

    if (lastGroup?.dateKey === dateKey) {
      lastGroup.transactions.push(transaction)
      return groups
    }

    groups.push({
      dateKey,
      title: formatDate(transaction.blockTime),
      transactions: [transaction],
    })
    return groups
  }, [])
}

function getTransactionStatus(transaction: WalletActivityTransaction): {
  color: 'danger' | 'default' | 'success'
  label: string
} {
  if (transaction.err) {
    return { color: 'danger', label: 'Failed' }
  }

  // Plain words for the network's confirmation levels (B-09).
  if (transaction.confirmationStatus === 'finalized' || transaction.confirmationStatus === 'confirmed') {
    return { color: 'success', label: 'Done' }
  }

  return { color: 'default', label: 'Waiting' }
}

export function WalletFeatureActivity() {
  const wallet = useMobileWallet()
  const { account, connect } = wallet

  return (
    <ShellUiPage>
      {account ? (
        <WalletFeatureActivityList account={account} />
      ) : (
        <WalletUiConnectButton connect={connect}>Connect Wallet</WalletUiConnectButton>
      )}
    </ShellUiPage>
  )
}

function WalletFeatureActivityList({ account }: { account: Account }) {
  const { cluster } = useAppCluster()
  const { tintColor } = useTheme()
  const activity = useGetTransactionSignatures(account.address)
  const transactions = activity.data
  const groups = groupTransactionsByDate(transactions ?? [])
  // A failed refetch keeps the last list, so say so rather than passing it off as current.
  const isStale = transactions !== undefined && activity.isError

  return (
    <View className="gap-5">
      <Card className="w-full gap-3 p-4">
        <Card.Body className="gap-3">
          <View className="gap-1">
            <View className="flex-row items-center justify-between gap-3">
              <View className="flex-row items-center gap-2">
                <Ionicons color={tintColor} name="time-outline" size={22} />
                <Card.Title className="text-xl font-bold">Activity</Card.Title>
              </View>
              <Button
                accessibilityLabel="Refresh activity"
                isDisabled={activity.isFetching}
                isIconOnly
                size="sm"
                variant="ghost"
                onPress={() => void activity.refetch()}
              >
                <Ionicons color={tintColor} name={activity.isFetching ? 'sync-outline' : 'refresh-outline'} size={20} />
              </Button>
            </View>
            <Card.Description className="leading-relaxed">Your latest transfers.</Card.Description>
          </View>
          {activity.isError && transactions === undefined ? (
            <ShellUiNotice
              description="Check your internet connection and tap refresh."
              detail={formatError(activity.error)}
              status="warning"
              title="Activity did not load"
            />
          ) : null}
        </Card.Body>
      </Card>

      {/* A failed first read shows only the notice above: falling through to the empty state would claim
          there is no activity, which is indistinguishable from a genuinely empty history. */}
      {activity.isLoading ? (
        <Text className="text-sm text-neutral-600 dark:text-neutral-300">Loading…</Text>
      ) : transactions === undefined ? null : groups.length ? (
        <View className="gap-5">
          {isStale ? (
            <Text className="text-sm text-neutral-500 dark:text-neutral-400">
              Last known activity. Tap refresh to try again.
            </Text>
          ) : null}
          {groups.map((group) => (
            <View className="gap-3" key={group.dateKey}>
              <Text className="text-sm font-semibold uppercase text-neutral-500 dark:text-neutral-400">
                {group.title}
              </Text>
              <Card className="w-full gap-3 p-4">
                <Card.Body className="gap-4">
                  {group.transactions.map((transaction) => {
                    const explorerUrl = getExplorerUrl({
                      network: {
                        id: cluster.id,
                        url: cluster.url,
                      },
                      path: `/tx/${transaction.signature}`,
                      provider: 'solana',
                    })
                    const transactionStatus = getTransactionStatus(transaction)

                    return (
                      <View className="flex-row items-center gap-3" key={transaction.signature}>
                        <Ionicons color={tintColor} name="swap-horizontal-outline" size={20} />
                        <View className="flex-1 gap-0.5">
                          <Text className="text-base font-semibold text-neutral-900 dark:text-white">Transfer</Text>
                          <Text className="text-sm text-neutral-600 dark:text-neutral-300">
                            {formatTime(transaction.blockTime)}
                          </Text>
                        </View>
                        <Chip color={transactionStatus.color} size="sm" variant="soft">
                          {transactionStatus.label}
                        </Chip>
                        {/* The network's record stays one tap away instead of a code on the screen (B-09). */}
                        <ShellUiInfo
                          accessibilityLabel="Transfer details"
                          link={{ label: 'View in Solana Explorer', url: explorerUrl }}
                          rows={[
                            {
                              label: 'When',
                              value: `${formatDate(transaction.blockTime)}, ${formatTime(transaction.blockTime)}`,
                            },
                            { label: 'Status', value: transactionStatus.label },
                          ]}
                          title="Transfer"
                        />
                      </View>
                    )
                  })}
                </Card.Body>
              </Card>
            </View>
          ))}
        </View>
      ) : (
        <Text className="text-sm text-neutral-600 dark:text-neutral-300">No transfers yet.</Text>
      )}
    </View>
  )
}
