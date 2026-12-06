import Ionicons from '@expo/vector-icons/Ionicons'
import { useQuery } from '@tanstack/react-query'
import { useMobileWallet } from '@wallet-ui/react-native-kit'
import { Button } from 'heroui-native/button'
import { useEffect } from 'react'
import { Text, View } from 'react-native'

import { explorerUrl, lamportsToSol, readPracticeReceipt } from '@/features/chats/util/practice-receipt'
import { useAppCluster } from '@/features/cluster/data-access/cluster-provider'
import { ShellUiInfo } from '@/features/shell/ui/shell-ui-info'
import type { ShellUiInfoRow } from '@/features/shell/ui/shell-ui-info'
import { formatError } from '@/features/wallet/util/format-error'

/** Who paid whom, in names: the reader's own wallet is "You", the other side is the chat peer. */
function partiesLine(source: string, destination: string, me: string | undefined, peerName: string) {
  if (me && source === me) return `You → ${peerName}`
  if (me && destination === me) return `${peerName} → You`
  return null
}

/** A Receipt in a chat: the facts are read from the chain by every reader, never from the message. */
export function ChatUiReceipt({
  fromMe,
  peerName,
  signature,
}: {
  fromMe: boolean
  peerName: string
  signature: string
}) {
  const { client, cluster } = useAppCluster()
  const { account } = useMobileWallet()
  const onPracticeNetwork = cluster.id === 'solana:devnet'
  const query = useQuery({
    enabled: onPracticeNetwork,
    queryFn: () => readPracticeReceipt(client, signature),
    queryKey: ['practice-receipt', signature],
    refetchInterval: (current) => (current.state.data?.status === 'pending' ? 2_000 : false),
    staleTime: Infinity,
  })
  const receipt = query.data
  const confirmed = receipt?.status === 'confirmed' ? receipt : null
  useEffect(() => {
    if (query.error) console.warn('Reading the receipt failed:', formatError(query.error))
  }, [query.error])
  const time = confirmed?.blockTime
    ? new Date(confirmed.blockTime * 1000).toLocaleTimeString([], { hour: '2-digit', hour12: false, minute: '2-digit' })
    : null
  // The addresses and the network's record wait under (i); the receipt itself speaks in names (B-09).
  const details: ShellUiInfoRow[] = confirmed
    ? [
        { label: 'From', value: confirmed.source },
        { label: 'To', value: confirmed.destination },
        { label: 'Money', value: 'Practice money, no real value' },
        { label: 'Signature', value: signature },
      ]
    : []

  return (
    <View
      className={`w-[80%] gap-2 rounded-2xl border border-neutral-200 bg-white p-3 dark:border-neutral-700 dark:bg-neutral-900 ${
        fromMe ? 'self-end' : 'self-start'
      }`}
    >
      <View className="flex-row items-center gap-2">
        <Ionicons color="#0EA5E9" name="receipt-outline" size={18} />
        <Text className="flex-1 text-sm font-semibold text-neutral-900 dark:text-white">Receipt · Practice money</Text>
        <ShellUiInfo
          accessibilityLabel="Receipt details"
          body="The receipt is read from the network on every phone, not taken from the message."
          link={{ label: 'View in Solana Explorer', url: explorerUrl(signature) }}
          rows={details}
          title="Receipt"
        />
      </View>

      {!onPracticeNetwork ? (
        <Text className="text-xs text-neutral-600 dark:text-neutral-400">
          Switch the network to practice in Settings to read this receipt.
        </Text>
      ) : query.isError ? (
        // What happened and what to do (B-07, B-09); the reason stays in the device log.
        <View className="gap-2">
          <Text className="text-xs text-neutral-600 dark:text-neutral-400">
            The receipt did not load. Check your internet connection and try again.
          </Text>
          <Button size="sm" variant="outline" onPress={() => void query.refetch()}>
            Try again
          </Button>
        </View>
      ) : !receipt || receipt.status === 'pending' ? (
        <View className="flex-row items-center gap-2">
          <Ionicons color="#0369A1" name="hourglass-outline" size={16} />
          <Text className="text-xs text-sky-800 dark:text-sky-200">Reading the payment from the network…</Text>
        </View>
      ) : receipt.status === 'failed' ? (
        <View className="flex-row items-center gap-2">
          <Ionicons color="#B91C1C" name="warning-outline" size={16} />
          <Text className="text-xs text-red-800 dark:text-red-200">The network did not accept this payment.</Text>
        </View>
      ) : (
        <View className="gap-1">
          <Text className="text-2xl font-bold text-neutral-900 dark:text-white">
            {lamportsToSol(receipt.lamports)} SOL
          </Text>
          {partiesLine(receipt.source, receipt.destination, account?.address, peerName) ? (
            <Text className="text-xs text-neutral-600 dark:text-neutral-400">
              {partiesLine(receipt.source, receipt.destination, account?.address, peerName)}
            </Text>
          ) : null}
          <View className="flex-row items-center gap-1">
            <Ionicons color="#047857" name="checkmark-circle" size={16} />
            <Text className="text-xs font-semibold text-emerald-800 dark:text-emerald-200">
              {time ? `Confirmed · ${time}` : 'Confirmed'}
            </Text>
          </View>
        </View>
      )}
    </View>
  )
}
