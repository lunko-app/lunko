import { useMobileWallet } from '@/adapters/wallet'
import { useEffect } from 'react'
import { StyleSheet, View } from 'react-native'

import { explorerUrl, lamportsToSol, readPracticeReceipt } from '@/features/chats/util/practice-receipt'
import { useAppCluster } from '@/features/cluster/data-access/cluster-provider'
import { ClusterUiPracticeFix } from '@/features/cluster/ui/cluster-ui-practice-switch'
import { formatClock } from '@/features/market/util/format'
import { useReceiptQuery } from '@/features/pay/data-access/use-receipt-query'
import { formatTokenAmount, PAY_COPY } from '@/features/pay/pay-copy'
import { PayUiLine } from '@/features/pay/ui/pay-ui-parts'
import { formatError } from '@/features/wallet/util/format-error'
import { useCopy, useUiLanguage } from '@/i18n/language'
import { Button } from '@/ui/button'
import { Icon } from '@/ui/icon'
import { MoneyLookScope, space, usePalette } from '@/ui/look'
import { type InfoRow, InfoButton } from '@/ui/sheet'
import { Card } from '@/ui/surface'
import { Txt } from '@/ui/text'

/** Who paid whom, in names: the reader's own wallet is "You", the other side is the chat peer. */
function partiesLine(source: string, destination: string, me: string | undefined, peerName: string, you: string) {
  if (me && source === me) return `${you} → ${peerName}`
  if (me && destination === me) return `${peerName} → ${you}`
  return null
}

/** A Receipt in a chat: the facts are read from the chain by every reader, never from the message. */
export function ChatUiReceipt(props: { fromMe: boolean; peerName: string; signature: string }) {
  return (
    <MoneyLookScope>
      <ChatUiReceiptInner {...props} />
    </MoneyLookScope>
  )
}

function ChatUiReceiptInner({ fromMe, peerName, signature }: { fromMe: boolean; peerName: string; signature: string }) {
  const { client, cluster } = useAppCluster()
  const { account } = useMobileWallet()
  const copy = useCopy(PAY_COPY)
  const lang = useUiLanguage()
  const palette = usePalette()
  const onPracticeNetwork = cluster.id === 'solana:devnet'
  const { checkAgain, notFound, query } = useReceiptQuery({
    enabled: onPracticeNetwork,
    key: ['practice-receipt', signature],
    read: () => readPracticeReceipt(client, signature),
  })
  const receipt = query.data
  const confirmed = receipt?.status === 'confirmed' ? receipt : null
  useEffect(() => {
    if (query.error) console.warn('Reading the receipt failed:', formatError(query.error))
  }, [query.error])
  const time = confirmed?.blockTime ? formatClock(new Date(confirmed.blockTime * 1000).toISOString()) : null
  // The addresses and the network's record wait under (i); the receipt itself speaks in names (B-09).
  const details: InfoRow[] = confirmed
    ? [
        { label: copy.from, value: confirmed.source },
        { label: copy.to, value: confirmed.destination },
        { label: copy.network, value: `Solana · ${copy.practiceShort}` },
        { label: copy.signature, value: signature },
      ]
    : []
  const parties = confirmed
    ? partiesLine(confirmed.source, confirmed.destination, account?.address, peerName, copy.you)
    : null

  return (
    <Card style={[styles.card, fromMe ? styles.mine : styles.theirs]}>
      <View style={styles.header}>
        <Icon color={palette.accentText} name="receipt" size={18} />
        <Txt numberOfLines={2} style={styles.flex} variant="subhead" weight={700}>
          {`${copy.receipt} · ${copy.practiceShort}`}
        </Txt>
        <InfoButton
          accessibilityLabel={copy.receiptDetails}
          body={copy.receiptBody}
          link={{ label: copy.viewInExplorer, url: explorerUrl(signature) }}
          rows={details}
          size={18}
          title={copy.receipt}
        />
      </View>

      {!onPracticeNetwork ? (
        // The title already says practice money; the button carries the action (B-09, C-135).
        <View style={styles.body}>
          <ClusterUiPracticeFix to="practice" />
        </View>
      ) : query.isError ? (
        // What happened and what to do (B-07, B-09); the reason stays in the device log.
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
      ) : (
        <View style={styles.body}>
          <Txt tabular variant="title2">{`${formatTokenAmount(lamportsToSol(receipt.lamports), lang)} SOL`}</Txt>
          {parties ? (
            <Txt tone="secondary" variant="subhead">
              {parties}
            </Txt>
          ) : null}
          <View style={styles.header}>
            <Icon color={palette.mood.calm.text} filled name="check-circle" size={16} />
            <Txt color={palette.mood.calm.text} variant="footnote" weight={600}>
              {time ? copy.confirmedAt(time) : copy.confirmed}
            </Txt>
          </View>
        </View>
      )}
    </Card>
  )
}

const styles = StyleSheet.create({
  body: { gap: space[2] },
  card: { gap: space[2], width: '80%' },
  flex: { flex: 1 },
  header: { alignItems: 'center', flexDirection: 'row', gap: space[2] },
  mine: { alignSelf: 'flex-end' },
  theirs: { alignSelf: 'flex-start' },
})
