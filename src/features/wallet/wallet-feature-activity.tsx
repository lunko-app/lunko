import { getExplorerUrl, useMobileWallet } from '@/adapters/wallet'
import type { Account } from '@/adapters/wallet'
import { useRouter } from 'expo-router'
import { StyleSheet, View } from 'react-native'

import { useAppCluster } from '@/features/cluster/data-access/cluster-provider'
import { ClusterUiPracticeTag } from '@/features/cluster/ui/cluster-ui-practice-tag'
import { PayUiLine, useWalletConnect } from '@/features/pay/ui/pay-ui-parts'
import { useActivitySymbol } from '@/features/wallet/data-access/use-activity-token'
import { useGetTransactionSignatures } from '@/features/wallet/data-access/use-get-transaction-signatures'
import { useOperationSummary } from '@/features/wallet/data-access/use-operation-summary'
import { MONEY_COPY, type MoneyCopy } from '@/features/wallet/money-copy'
import {
  activityAssetText,
  type AssetChange,
  formatAssetChange,
  type OperationSummary,
} from '@/features/wallet/util/operation-summary'
import { localClock, localDay } from '@/i18n/format'
import { useCopy, type UiLanguage, useUiLanguage } from '@/i18n/language'
import { Button, IconButton } from '@/ui/button'
import { Icon, type IconName } from '@/ui/icon'
import { radius, space, usePalette } from '@/ui/look'
import { InfoButton } from '@/ui/sheet'
import { Card, Screen, SectionTitle } from '@/ui/surface'
import { Txt } from '@/ui/text'

// The wallet's latest operations, by day. The network's record stays one tap away under (i),
// never as a code on the screen.

type Operation = NonNullable<ReturnType<typeof useGetTransactionSignatures>['data']>[number]
type OperationState = 'done' | 'failed' | 'waiting'

function dateOf(operation: Operation): Date | null {
  return operation.blockTime === null ? null : new Date(Number(operation.blockTime) * 1000)
}

function dayText(date: Date | null, lang: UiLanguage, copy: MoneyCopy): string {
  return date ? localDay(lang, date) : copy.unknownDate
}

function timeText(date: Date | null): string {
  return date ? localClock(date) : '—'
}

// The heading shows the reader's local date, so the group key is local too: a UTC key would split
// one local day in two.
function dayKey(date: Date | null): string {
  return date ? `${date.getFullYear()}-${date.getMonth() + 1}-${date.getDate()}` : 'unknown'
}

function stateOf(operation: Operation): OperationState {
  if (operation.err) return 'failed'
  // Plain words for the network's confirmation levels.
  return operation.confirmationStatus === 'finalized' || operation.confirmationStatus === 'confirmed'
    ? 'done'
    : 'waiting'
}

export function WalletFeatureActivity() {
  const copy = useCopy(MONEY_COPY)
  const router = useRouter()
  const { account, connect } = useMobileWallet()
  const connection = useWalletConnect(connect)

  return (
    <Screen
      header={
        <View style={styles.header}>
          <IconButton accessibilityLabel={copy.back} icon="caret-left" onPress={() => router.back()} />
          <Txt accessibilityRole="header" style={styles.flex} variant="title2">
            {copy.activity}
          </Txt>
          <ClusterUiPracticeTag />
        </View>
      }
    >
      {account ? (
        <ActivityList account={account} />
      ) : (
        <Card style={styles.gap}>
          <Txt tone="secondary" variant="body">
            {copy.connectBody}
          </Txt>
          {connection.problem ? (
            <PayUiLine info={connection.problemInfo} text={connection.problem} tone="caution" />
          ) : null}
          <Button icon="wallet" loading={connection.connecting} onPress={() => void connection.connect()}>
            {copy.connect}
          </Button>
        </Card>
      )}
    </Screen>
  )
}

function ActivityList({ account }: { account: Account }) {
  const copy = useCopy(MONEY_COPY)
  const lang = useUiLanguage()
  const activity = useGetTransactionSignatures(account.address)
  const operations = activity.data
  // A failed refresh keeps the last list: say so rather than pass it off as current.
  const stale = operations !== undefined && activity.isError

  if (operations === undefined) {
    if (activity.isError) {
      return (
        <Card style={styles.gap}>
          <Txt tone="secondary" variant="body">
            {copy.activityFailed}
          </Txt>
          <Button icon="arrow-clockwise" kind="secondary" onPress={() => void activity.refetch()} size="small">
            {copy.tryAgain}
          </Button>
        </Card>
      )
    }
    return <Card style={styles.placeholder}>{null}</Card>
  }
  if (operations.length === 0) {
    return (
      <Txt tone="secondary" variant="body">
        {copy.activityEmpty}
      </Txt>
    )
  }

  const groups: { key: string; title: string; operations: Operation[] }[] = []
  for (const operation of operations) {
    const date = dateOf(operation)
    const key = dayKey(date)
    const last = groups.at(-1)
    if (last?.key === key) last.operations.push(operation)
    else groups.push({ key, operations: [operation], title: dayText(date, lang, copy) })
  }

  return (
    <>
      {stale ? <PayUiLine text={copy.activityStale} tone="quiet" /> : null}
      {groups.map((group) => (
        <View key={group.key} style={styles.gap}>
          <SectionTitle>{group.title}</SectionTitle>
          <Card padded={false} style={styles.list}>
            {group.operations.map((operation) => (
              <OperationRow address={account.address} key={operation.signature} operation={operation} />
            ))}
          </Card>
        </View>
      ))}
    </>
  )
}

const KIND_ICONS: Record<OperationSummary['kind'], IconName> = {
  other: 'arrows-left-right',
  received: 'arrow-down-left',
  sent: 'arrow-up-right',
  swap: 'arrows-down-up',
}

function OperationRow({ address, operation }: { address: Account['address']; operation: Operation }) {
  const copy = useCopy(MONEY_COPY)
  const lang = useUiLanguage()
  const palette = usePalette()
  const { cluster } = useAppCluster()
  const state = stateOf(operation)
  // A failed operation moved nothing; its record says so without a second request.
  const summary = useOperationSummary(address, operation.signature, state !== 'failed').data
  const kind = summary?.kind ?? 'other'
  const payCluster = cluster.id === 'solana:mainnet' ? 'mainnet-beta' : 'devnet'
  const outItem = summary?.out ?? null
  const inItem = summary?.in ?? null
  const outKnown = outItem ? formatAssetChange(outItem, payCluster, lang) : null
  const inKnown = inItem ? formatAssetChange(inItem, payCluster, lang) : null
  // A bought stock or another token outside the payment currencies: named the way "My money" names it.
  const mainnet = payCluster === 'mainnet-beta'
  const outSymbol = useActivitySymbol(outItem?.mint ?? null, mainnet && outItem !== null && outKnown === null)
  const inSymbol = useActivitySymbol(inItem?.mint ?? null, mainnet && inItem !== null && inKnown === null)
  const assetText = (item: AssetChange | null, known: string | null, symbol: string | null | undefined) =>
    item ? activityAssetText(item, known, symbol, lang, copy.otherToken) : null
  const outText = assetText(outItem, outKnown, outSymbol)
  const inText = assetText(inItem, inKnown, inSymbol)
  const title =
    kind === 'sent'
      ? copy.opSent
      : kind === 'received'
        ? copy.opReceived
        : kind === 'swap'
          ? copy.opSwap
          : copy.operation
  const amountText =
    kind === 'swap'
      ? `${outText} → ${inText}`
      : kind === 'sent'
        ? `−${outText}`
        : kind === 'received'
          ? `+${inText}`
          : null
  const tone = state === 'done' ? palette.mood.calm : state === 'failed' ? palette.mood.danger : palette.mood.caution
  const word = state === 'done' ? copy.statusDone : state === 'failed' ? copy.statusFailed : copy.statusWaiting
  const date = dateOf(operation)
  const explorerUrl = getExplorerUrl({
    network: { id: cluster.id, url: cluster.url },
    path: `/tx/${operation.signature}`,
    provider: 'solana',
  })
  return (
    <View style={styles.row}>
      <View style={[styles.badge, { backgroundColor: palette.sunken }]}>
        <Icon color={palette.text} name={KIND_ICONS[kind]} size={18} />
      </View>
      <View style={styles.flex}>
        <Txt variant="bodyStrong">{title}</Txt>
        <Txt tabular tone="secondary" variant="subhead">
          {amountText ? `${amountText} · ${timeText(date)}` : timeText(date)}
        </Txt>
      </View>
      <View style={[styles.pill, { backgroundColor: tone.tint }]}>
        <Txt color={tone.text} variant="caption">
          {word}
        </Txt>
      </View>
      <InfoButton
        link={{ label: copy.viewExplorer, url: explorerUrl }}
        rows={[
          ...(amountText ? [{ label: copy.amount, value: amountText }] : []),
          { label: copy.when, value: `${dayText(date, lang, copy)}, ${timeText(date)}` },
          { label: copy.status, value: word },
        ]}
        size={18}
        title={title}
      />
    </View>
  )
}

const styles = StyleSheet.create({
  badge: { alignItems: 'center', borderRadius: radius.sm, height: 36, justifyContent: 'center', width: 36 },
  flex: { flex: 1 },
  gap: { gap: space[3] },
  header: { alignItems: 'center', flexDirection: 'row', gap: space[2], paddingTop: space[2] },
  list: { paddingHorizontal: space[3], paddingVertical: space[1] },
  pill: { borderRadius: radius.pill, paddingHorizontal: space[2], paddingVertical: 2 },
  placeholder: { height: 160, opacity: 0.6 },
  row: { alignItems: 'center', flexDirection: 'row', gap: space[3], minHeight: 60 },
})
