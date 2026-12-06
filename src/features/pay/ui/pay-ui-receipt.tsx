import Ionicons from '@expo/vector-icons/Ionicons'
import { createSolanaRpc } from '@solana/kit'
import { useQuery } from '@tanstack/react-query'
import { useMobileWallet } from '@wallet-ui/react-native-kit'
import { Button } from 'heroui-native/button'
import { Chip } from 'heroui-native/chip'
import { useEffect } from 'react'
import { Linking, Pressable, Text, View } from 'react-native'

import { EDGE_RPC_URL } from '@/core/config'
import type { SolanaClient } from '@/features/cluster/data-access/create-solana-client'
import { formatClock } from '@/features/market/util/format'
import { formatUah, useFiatEstimate } from '@/features/pay/data-access/use-fiat-estimate'
import { explorerTxUrl, formatTransferAmount, readChainTransfer } from '@/features/pay/util/chain-transfer'
import { currencyOfMint } from '@/features/pay/util/pay-assets'
import type { PayCluster, PayCurrency } from '@/features/pay/util/pay-request'
import { ShellUiInfo, type ShellUiInfoRow } from '@/features/shell/ui/shell-ui-info'
import { useWalletLink } from '@/features/wallet/data-access/use-wallet-link'
import { formatError } from '@/features/wallet/util/format-error'

// A receipt is read from its own network through Lunko Edge, whatever network the app is set to.
const readers: Partial<Record<PayCluster, SolanaClient>> = {}
function readerFor(cluster: PayCluster): SolanaClient {
  // Only `rpc` is used to read a confirmed transaction.
  readers[cluster] ??= {
    rpc: createSolanaRpc(cluster === 'mainnet-beta' ? EDGE_RPC_URL.mainnet : EDGE_RPC_URL.devnet),
  } as unknown as SolanaClient
  return readers[cluster]
}

function FiatLine({ amount, currency }: { amount: string; currency: PayCurrency }) {
  const fiat = useFiatEstimate(currency, amount)
  if (!fiat.data) return null
  return (
    <View className="flex-row flex-wrap items-center gap-x-2">
      <Text className="text-xs text-neutral-600 dark:text-neutral-400">
        {`${formatUah(fiat.data.uah)} · as of ${formatClock(fiat.data.asOf)}`}
      </Text>
      {fiat.data.attribution.map((line) => (
        <Pressable accessibilityRole="link" key={line.url} onPress={() => void Linking.openURL(line.url)}>
          <Text className="text-xs text-sky-700 underline dark:text-sky-300">{line.text}</Text>
        </Pressable>
      ))}
    </View>
  )
}

/**
 * A Receipt in a chat (GLOSSARY «Квитанція»): only facts from the chain, read by every reader, never
 * from the message. The hryvnia estimate is computed when it is looked at, never stored (A-10).
 */
export function PayUiReceipt({
  cluster,
  fromMe,
  peerName,
  signature,
}: {
  cluster: PayCluster
  fromMe: boolean
  peerName: string
  signature: string
}) {
  const { account } = useMobileWallet()
  const { identity, linked } = useWalletLink()
  const practice = cluster === 'devnet'
  const query = useQuery({
    queryFn: () => readChainTransfer(readerFor(cluster), signature),
    queryKey: ['receipt', cluster, signature],
    refetchInterval: (current) => (current.state.data?.status === 'pending' ? 2_000 : false),
    staleTime: Infinity,
  })
  useEffect(() => {
    if (query.error) console.warn('Reading the receipt failed:', formatError(query.error))
  }, [query.error])
  const receipt = query.data
  const confirmed = receipt?.status === 'confirmed' ? receipt : null
  const currency = confirmed ? currencyOfMint(cluster, confirmed.mint) : null
  const amount = confirmed ? formatTransferAmount(confirmed) : null
  const me = account?.address ?? linked?.address
  const parties = confirmed
    ? me === confirmed.from
      ? `You → ${peerName}`
      : me === confirmed.to
        ? `${peerName} → You`
        : null
    : null
  // The payer's Seeker badge, only when Edge has checked it for the wallet that paid (H-07).
  const payerBadge = fromMe && confirmed && linked?.address === confirmed.from && identity.data?.seeker === true
  const time = confirmed?.blockTime ? formatClock(new Date(confirmed.blockTime * 1000).toISOString()) : null
  // The addresses and the network's record wait under (i); the receipt itself speaks in names (B-09).
  const details: ShellUiInfoRow[] = confirmed
    ? [
        { label: 'From', value: confirmed.from },
        { label: 'To', value: confirmed.to },
        { label: 'Network', value: practice ? 'Solana · Practice money, no real value' : 'Solana' },
        ...(confirmed.mint ? [{ label: 'Token', value: confirmed.mint }] : []),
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
        <Text className="flex-1 text-sm font-semibold text-neutral-900 dark:text-white">
          {practice ? 'Receipt · Practice money' : 'Receipt'}
        </Text>
        <ShellUiInfo
          accessibilityLabel="Receipt details"
          body="The receipt is read from the network on every phone, not taken from the message."
          link={{ label: 'View in Solana Explorer', url: explorerTxUrl(signature, cluster) }}
          rows={details}
          title="Receipt"
        />
      </View>

      {query.isError ? (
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
      ) : receipt.status === 'unreadable' || !confirmed || !currency || !amount ? (
        <Text className="text-xs text-neutral-600 dark:text-neutral-400">
          This is not a LUNKO payment, so there is no receipt to show.
        </Text>
      ) : (
        <View className="gap-1">
          <Text className="text-2xl font-bold text-neutral-900 dark:text-white">{`${amount} ${currency}`}</Text>
          {practice ? null : <FiatLine amount={amount} currency={currency} />}
          {parties ? <Text className="text-xs text-neutral-600 dark:text-neutral-400">{parties}</Text> : null}
          <View className="flex-row items-center gap-2">
            <Ionicons color="#047857" name="checkmark-circle" size={16} />
            <Text className="text-xs font-semibold text-emerald-800 dark:text-emerald-200">
              {time ? `Confirmed · ${time}` : 'Confirmed'}
            </Text>
            {payerBadge ? (
              <Chip color="success" size="sm" variant="soft">
                Seeker
              </Chip>
            ) : null}
          </View>
        </View>
      )}
    </View>
  )
}
