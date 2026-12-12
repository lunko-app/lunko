import { createSolanaRpc } from '@solana/kit'
import { useMobileWallet } from '@/adapters/wallet'
import { useEffect } from 'react'
import { StyleSheet, View } from 'react-native'

import { EDGE_RPC_URL } from '@/core/config'
import type { SolanaClient } from '@/features/cluster/data-access/create-solana-client'
import { formatClock } from '@/features/market/util/format'
import { useReceiptQuery } from '@/features/pay/data-access/use-receipt-query'
import { formatTokenAmount, PAY_COPY } from '@/features/pay/pay-copy'
import { PayUiFiatLine, PayUiLine } from '@/features/pay/ui/pay-ui-parts'
import { explorerTxUrl, formatTransferAmount, readChainTransfer } from '@/features/pay/util/chain-transfer'
import { currencyOfMint } from '@/features/pay/util/pay-assets'
import type { PayCluster } from '@/features/pay/util/pay-request'
import { useWalletLink } from '@/features/wallet/data-access/use-wallet-link'
import { formatError } from '@/features/wallet/util/format-error'
import { useCopy, useUiLanguage } from '@/i18n/language'
import { Button } from '@/ui/button'
import { Icon } from '@/ui/icon'
import { MoneyLookScope, space, usePalette } from '@/ui/look'
import { type InfoRow, InfoButton } from '@/ui/sheet'
import { Card } from '@/ui/surface'
import { Txt } from '@/ui/text'

// A receipt is read from its own network through Lunko Edge, whatever network the app is set to.
const readers: Partial<Record<PayCluster, SolanaClient>> = {}
function readerFor(cluster: PayCluster): SolanaClient {
  // Only `rpc` is used to read a confirmed transaction.
  readers[cluster] ??= {
    rpc: createSolanaRpc(cluster === 'mainnet-beta' ? EDGE_RPC_URL.mainnet : EDGE_RPC_URL.devnet),
  } as unknown as SolanaClient
  return readers[cluster]
}

/**
 * A Receipt in a chat (GLOSSARY «Квитанція»): only facts from the chain, read by every reader, never
 * from the message. The estimate in the reader's currency is computed when it is looked at, never
 * stored (A-10).
 */
export function PayUiReceipt(props: { cluster: PayCluster; fromMe: boolean; peerName: string; signature: string }) {
  return (
    <MoneyLookScope>
      <PayUiReceiptInner {...props} />
    </MoneyLookScope>
  )
}

function PayUiReceiptInner({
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
  const copy = useCopy(PAY_COPY)
  const lang = useUiLanguage()
  const palette = usePalette()
  const practice = cluster === 'devnet'
  const { checkAgain, notFound, query } = useReceiptQuery({
    key: ['receipt', cluster, signature],
    read: () => readChainTransfer(readerFor(cluster), signature),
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
      ? `${copy.you} → ${peerName}`
      : me === confirmed.to
        ? `${peerName} → ${copy.you}`
        : null
    : null
  // The payer's Seeker badge, only when Edge has checked it for the wallet that paid (H-07).
  const payerBadge = fromMe && confirmed && linked?.address === confirmed.from && identity.data?.seeker === true
  const time = confirmed?.blockTime ? formatClock(new Date(confirmed.blockTime * 1000).toISOString()) : null
  const networkText = practice ? `Solana · ${copy.practiceShort}` : 'Solana'
  // The addresses and the network's record wait under (i); the receipt itself speaks in names (B-09).
  const details: InfoRow[] = confirmed
    ? [
        { label: copy.from, value: confirmed.from },
        { label: copy.to, value: confirmed.to },
        { label: copy.network, value: networkText },
        ...(confirmed.mint ? [{ label: copy.token, value: confirmed.mint }] : []),
        { label: copy.signature, value: signature },
      ]
    : []

  return (
    <Card style={[styles.card, fromMe ? styles.mine : styles.theirs]}>
      <View style={styles.header}>
        <Icon color={palette.accentText} name="receipt" size={18} />
        <Txt numberOfLines={2} style={styles.flex} variant="subhead" weight={700}>
          {practice ? `${copy.receipt} · ${copy.practiceShort}` : copy.receipt}
        </Txt>
        <InfoButton
          accessibilityLabel={copy.receiptDetails}
          body={copy.receiptBody}
          link={{ label: copy.viewInExplorer, url: explorerTxUrl(signature, cluster) }}
          rows={details}
          size={18}
          title={copy.receipt}
        />
      </View>

      {query.isError ? (
        <View style={styles.body}>
          <PayUiLine text={copy.receiptFailed} tone="caution" />
          <Button icon="arrow-clockwise" kind="secondary" onPress={() => void query.refetch()} size="small">
            {copy.tryAgain}
          </Button>
        </View>
      ) : notFound ? (
        // The network has not shown the payment for the whole limit: it stops asking until the person checks again (T-209).
        <View style={styles.body}>
          <PayUiLine text={copy.receiptNotFound} tone="caution" />
          <Button icon="arrow-clockwise" kind="secondary" onPress={checkAgain} size="small">
            {copy.checkAgain}
          </Button>
        </View>
      ) : !receipt || receipt.status === 'pending' ? (
        <PayUiLine text={copy.readingReceipt} tone="quiet" />
      ) : receipt.status === 'failed' ? (
        <PayUiLine text={copy.notAccepted} tone="danger" />
      ) : receipt.status === 'unreadable' || !confirmed || !currency || !amount ? (
        <Txt tone="secondary" variant="subhead">
          {copy.notLunko}
        </Txt>
      ) : (
        <View style={styles.body}>
          <Txt tabular variant="title2">{`${formatTokenAmount(amount, lang)} ${currency}`}</Txt>
          {practice ? null : <PayUiFiatLine amount={amount} currency={currency} />}
          {parties ? (
            <Txt tone="secondary" variant="subhead">
              {parties}
            </Txt>
          ) : null}
          <View style={styles.header}>
            <Icon color={palette.mood.calm.text} filled name="check-circle" size={16} />
            <Txt color={palette.mood.calm.text} style={styles.flex} variant="footnote" weight={600}>
              {time ? copy.confirmedAt(time) : copy.confirmed}
            </Txt>
            {payerBadge ? (
              <View style={[styles.badge, { backgroundColor: palette.mood.calm.tint }]}>
                <Txt color={palette.mood.calm.text} variant="caption">
                  Seeker
                </Txt>
              </View>
            ) : null}
          </View>
        </View>
      )}
    </Card>
  )
}

const styles = StyleSheet.create({
  badge: { borderRadius: 999, paddingHorizontal: space[2], paddingVertical: 2 },
  body: { gap: space[2] },
  card: { gap: space[2], width: '80%' },
  flex: { flex: 1 },
  header: { alignItems: 'center', flexDirection: 'row', gap: space[2] },
  mine: { alignSelf: 'flex-end' },
  theirs: { alignSelf: 'flex-start' },
})
