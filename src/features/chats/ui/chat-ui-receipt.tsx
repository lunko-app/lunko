import Ionicons from '@expo/vector-icons/Ionicons'
import { useQuery } from '@tanstack/react-query'
import { Linking, Pressable, Text, View } from 'react-native'

import { shortAddress } from '@/features/chats/util/chat-links'
import { explorerUrl, lamportsToSol, readPracticeReceipt } from '@/features/chats/util/practice-receipt'
import { useAppCluster } from '@/features/cluster/data-access/cluster-provider'

/** A Receipt in a chat: the facts are read from the chain by every reader, never from the message. */
export function ChatUiReceipt({ fromMe, signature }: { fromMe: boolean; signature: string }) {
  const { client, cluster } = useAppCluster()
  const onPracticeNetwork = cluster.id === 'solana:devnet'
  const query = useQuery({
    enabled: onPracticeNetwork,
    queryFn: () => readPracticeReceipt(client, signature),
    queryKey: ['practice-receipt', signature],
    refetchInterval: (current) => (current.state.data?.status === 'pending' ? 2_000 : false),
    staleTime: Infinity,
  })
  const receipt = query.data

  return (
    <View
      className={`w-[80%] gap-2 rounded-2xl border border-neutral-200 bg-white p-3 dark:border-neutral-700 dark:bg-neutral-900 ${
        fromMe ? 'self-end' : 'self-start'
      }`}
    >
      <View className="flex-row items-center gap-2">
        <Ionicons color="#0EA5E9" name="receipt-outline" size={18} />
        <Text className="flex-1 text-sm font-semibold text-neutral-900 dark:text-white">Receipt · Practice money</Text>
      </View>

      {!onPracticeNetwork ? (
        <Text className="text-xs text-neutral-600 dark:text-neutral-400">
          Switch the network to practice in Settings to read this receipt.
        </Text>
      ) : query.isError ? (
        <Text className="text-xs text-neutral-600 dark:text-neutral-400">The receipt cannot be read right now.</Text>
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
          <Text className="text-xs text-neutral-600 dark:text-neutral-400">
            {shortAddress(receipt.source)} → {shortAddress(receipt.destination)}
          </Text>
          <View className="flex-row items-center gap-1">
            <Ionicons color="#047857" name="checkmark-circle" size={16} />
            <Text className="text-xs font-semibold text-emerald-800 dark:text-emerald-200">
              Confirmed
              {receipt.blockTime
                ? ` · ${new Date(receipt.blockTime * 1000).toLocaleTimeString([], { hour: '2-digit', hour12: false, minute: '2-digit' })}`
                : ''}
            </Text>
          </View>
        </View>
      )}

      <Pressable accessibilityRole="link" onPress={() => void Linking.openURL(explorerUrl(signature))}>
        <Text className="text-xs text-sky-700 underline dark:text-sky-300">View in Solana Explorer</Text>
      </Pressable>
    </View>
  )
}
