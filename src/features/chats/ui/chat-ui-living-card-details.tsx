import { useState } from 'react'
import { StyleSheet, View } from 'react-native'

import { MARKET_COPY, type MarketCopy } from '@/features/market/market-copy'
import { olderAsOf } from '@/features/market/data-access/market-edge'
import type { TokenCardData, TokenPool } from '@/features/market/data-access/token-card'
import {
  lockedShare,
  useHoldersChart,
  usePoolLocks,
  useTopHolders,
  type HoldersPoint,
  type HoldersRange,
  type LockedShare,
  type PoolLock,
  type TopHolder,
} from '@/features/market/data-access/token-details'
import { MarketUiGtScore } from '@/features/market/ui/market-ui-gt-score'
import { MarketUiHoldersChart } from '@/features/market/ui/market-ui-holders-chart'
import {
  formatClock,
  formatCount,
  formatPercent,
  formatScore,
  formatSignedCount,
  formatUsd,
  noData,
} from '@/features/market/util/format'
import { holdersChange } from '@/features/market/util/holders-chart'
import { type UiLanguage, useCopy, useUiLanguage } from '@/i18n/language'
import { Button } from '@/ui/button'
import { Segmented } from '@/ui/controls'
import { radius, space, usePalette } from '@/ui/look'
import { InfoButton } from '@/ui/sheet'
import { Well } from '@/ui/surface'
import { Txt } from '@/ui/text'

// "Details" of a Living Card (P-17): holders and liquidity. Missing data reads "No data", never
// zero. Holders appear by rank with the exchange or protocol name the provider gives, or
// "Wallet": never by address, never matched to a LUNKO @name. No list of top traders (P-05).

const FIRST_HOLDERS = 10

export function ChatUiLivingCardDetails({ card }: { card: TokenCardData }) {
  const copy = useCopy(MARKET_COPY)
  const lang = useUiLanguage()
  const [range, setRange] = useState<HoldersRange>('7')
  const holders = useTopHolders(card.mint)
  const chart = useHoldersChart(card.mint, range)
  const locks = usePoolLocks(card.pools)
  // Holder and lock data can be older than the card's prices: then the section says so.
  const detailsAsOf = [holders.data?.asOf, chart.data?.asOf, locks.data?.asOf]
    .filter((time): time is string => time !== undefined)
    .reduce<string | null>((oldest, time) => (oldest === null ? time : olderAsOf(oldest, time)), null)

  return (
    <View style={styles.details}>
      <Well style={styles.section}>
        <View style={styles.headRow}>
          <Txt accessibilityRole="header" style={styles.flex} variant="callout">
            {copy.holders}
          </Txt>
          <Txt tabular variant="callout">
            {formatCount(card.holders.count, lang)}
          </Txt>
          <InfoButton body={copy.holdersInfo} size={18} title={copy.holders} />
        </View>
        <HoldersTrend
          copy={copy}
          dimmed={chart.isPlaceholderData}
          lang={lang}
          onRange={setRange}
          pending={chart.isPending}
          points={chart.data?.points ?? []}
          range={range}
          shownRange={chart.data?.range ?? range}
        />
        <Distribution card={card} copy={copy} lang={lang} />
      </Well>

      {/* A block with nothing to show is left out rather than shown empty. */}
      {holders.isPending || (holders.data?.holders.length ?? 0) > 0 ? (
        <Well style={styles.section}>
          <LargestHolders copy={copy} holders={holders.data?.holders ?? []} lang={lang} pending={holders.isPending} />
        </Well>
      ) : null}

      <Well style={styles.section}>
        <LiquiditySection card={card} copy={copy} lang={lang} locks={locks.data?.pools} pending={locks.isLoading} />
      </Well>

      <View style={styles.facts}>
        <Fact label={copy.marketCap} value={formatUsd(card.marketCapUsd, lang)} />
        <Fact label={copy.gtScore} value={formatScore(card.gtScore, lang)} />
      </View>
      {card.gtScoreParts !== null ? <MarketUiGtScore parts={card.gtScoreParts} /> : null}
      {detailsAsOf !== null && formatClock(detailsAsOf) !== formatClock(card.asOf) ? (
        <Txt tone="tertiary" variant="footnote">
          {copy.detailsAsOf(formatClock(detailsAsOf))}
        </Txt>
      ) : null}
    </View>
  )
}

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.fact}>
      <Txt tone="tertiary" variant="footnote">
        {label}
      </Txt>
      <Txt tabular variant="callout">
        {value}
      </Txt>
    </View>
  )
}

function HoldersTrend({
  copy,
  dimmed,
  lang,
  onRange,
  pending,
  points,
  range,
  shownRange,
}: {
  copy: MarketCopy
  dimmed: boolean
  lang: UiLanguage
  onRange: (range: HoldersRange) => void
  pending: boolean
  points: HoldersPoint[]
  range: HoldersRange
  /** The range of the points on screen; differs from `range` while the next one loads. */
  shownRange: HoldersRange
}) {
  const change = holdersChange(points)
  const summary =
    change === null ? null : `${formatSignedCount(change.delta, lang)} ${copy.span(shownRange, change.since)}`
  // No history for the first range: the trend is left out instead of an empty chart.
  if (range === '7' && !pending && change === null) return null

  return (
    <View style={styles.trend}>
      <Segmented
        items={(['7', '30', 'max'] as const).map((days) => ({ id: days, label: copy.ranges[days] }))}
        onSelect={onRange}
        selected={range}
      />
      <Txt numberOfLines={1} tabular tone="secondary" variant="footnote">
        {summary ?? (pending ? copy.loading : noData(lang))}
      </Txt>
      {change !== null && summary !== null ? (
        <MarketUiHoldersChart
          accessibilityLabel={copy.holdersChartLabel(
            summary,
            formatCount(change.from, lang),
            formatCount(change.to, lang),
          )}
          dimmed={dimmed}
          points={points}
        />
      ) : null}
    </View>
  )
}

/** One stacked bar of the holder distribution (top 10 · 11–20 · 21–40 · everyone else) with a legend. */
function Distribution({ card, copy, lang }: { card: TokenCardData; copy: MarketCopy; lang: UiLanguage }) {
  const palette = usePalette()
  const parts = [
    { color: palette.accents.iris.fill, label: copy.distribution.top10, value: card.holders.top10 },
    { color: palette.accents.pulse.fill, label: copy.distribution.top11to20, value: card.holders.top11to20 },
    { color: palette.accents.sun.fill, label: copy.distribution.top21to40, value: card.holders.top21to40 },
    { color: palette.accents.quiet.fill, label: copy.distribution.rest, value: card.holders.rest },
  ]
  const known = parts.some((part) => part.value !== null)
  return (
    <View style={styles.distribution}>
      <View style={[styles.stack, { backgroundColor: palette.dark ? palette.raised : palette.surface }]}>
        {known
          ? parts.map((part) =>
              part.value === null || part.value <= 0 ? null : (
                <View key={part.label} style={{ backgroundColor: part.color, flex: part.value }} />
              ),
            )
          : null}
      </View>
      <View style={styles.legend}>
        {parts.map((part) => (
          <View key={part.label} style={styles.legendItem}>
            <View style={[styles.dot, { backgroundColor: part.color }]} />
            <Txt numberOfLines={1} style={styles.flex} tone="secondary" variant="footnote">
              {part.label}
            </Txt>
            <Txt tabular variant="footnote" weight={700}>
              {formatPercent(part.value, lang)}
            </Txt>
          </View>
        ))}
      </View>
    </View>
  )
}

function LargestHolders({
  copy,
  holders,
  lang,
  pending,
}: {
  copy: MarketCopy
  holders: TopHolder[]
  lang: UiLanguage
  pending: boolean
}) {
  const [all, setAll] = useState(false)
  const shown = all ? holders : holders.slice(0, FIRST_HOLDERS)

  return (
    <>
      <Txt accessibilityRole="header" variant="callout">
        {copy.largestHolders}
      </Txt>
      {holders.length === 0 ? (
        <Txt tone="tertiary" variant="footnote">
          {pending ? copy.loading : noData(lang)}
        </Txt>
      ) : (
        shown.map((holder) => (
          <View key={holder.rank} style={styles.holder}>
            <Txt align="right" style={styles.rank} tabular tone="tertiary" variant="footnote">
              {holder.rank}
            </Txt>
            <Txt numberOfLines={1} style={styles.flex} variant="subhead">
              {holder.name === 'Wallet' ? copy.wallet : holder.name}
            </Txt>
            <Txt tabular variant="subhead" weight={700}>
              {formatPercent(holder.sharePercent, lang)}
            </Txt>
          </View>
        ))
      )}
      {holders.length > FIRST_HOLDERS ? (
        <Button kind="ghost" onPress={() => setAll((value) => !value)} size="small">
          {all ? copy.showFewer : copy.showAll(holders.length)}
        </Button>
      ) : null}
    </>
  )
}

function lockedLabel(share: LockedShare, copy: MarketCopy): string {
  if (share.total === 0) return copy.lockedNone
  if (share.known > 0 && share.known < share.total) return copy.lockedSome(share.known, share.total)
  return copy.lockedAll(share.total)
}

function poolFigures(pool: TokenPool, lock: PoolLock | undefined, copy: MarketCopy, lang: UiLanguage): string {
  const figures = [
    `${copy.poolLiquidity} ${formatUsd(pool.liquidityUsd, lang)}`,
    `${copy.volume24h} ${formatUsd(pool.volume24hUsd, lang)}`,
    `${copy.buys} ${formatCount(pool.buys24h, lang)}`,
    `${copy.sells} ${formatCount(pool.sells24h, lang)}`,
  ]
  if (lock !== undefined) figures.push(`${copy.locked} ${formatPercent(lock.lockedPercent, lang)}`)
  return figures.join(' · ')
}

function LiquiditySection({
  card,
  copy,
  lang,
  locks,
  pending,
}: {
  card: TokenCardData
  copy: MarketCopy
  lang: UiLanguage
  locks: Record<string, PoolLock> | undefined
  pending: boolean
}) {
  const palette = usePalette()
  const share = lockedShare(card.pools, locks)
  // The provider's total counts only this token's side of every pool, while a pool's figure counts
  // both tokens of the pair; the words say which is which, so one never reads as less than the other.
  const total =
    card.liquidityUsd === null
      ? noData(lang)
      : copy.liquidityTotal(formatUsd(card.liquidityUsd, lang), card.symbol || card.name || copy.unnamedToken)
  // The risk signal's figure, said in the same words, so the card and its details never disagree.
  const paired = card.pairedLiquidity

  return (
    <>
      <View style={styles.headRow}>
        <Txt accessibilityRole="header" style={styles.flex} variant="callout">
          {copy.liquidity}
        </Txt>
        <InfoButton
          body={paired === null ? copy.liquidityInfo : `${copy.liquidityInfo} ${copy.liquidityPairedInfo}`}
          size={18}
          title={copy.liquidity}
        />
      </View>
      <Txt tabular variant="subhead">
        {total}
      </Txt>
      {paired !== null && paired.pools > 0 ? (
        <Txt tabular tone="secondary" variant="footnote">
          {copy.liquidityPaired(formatUsd(paired.usd, lang))}
        </Txt>
      ) : null}
      <Txt tabular tone="secondary" variant="footnote">
        {`${copy.volume24h} ${formatUsd(card.volume24hUsd, lang)}`}
      </Txt>
      {pending || share.percent !== null ? (
        <View style={styles.bar}>
          <View style={styles.barHead}>
            <Txt numberOfLines={1} style={styles.flex} tone="secondary" variant="footnote">
              {lockedLabel(share, copy)}
            </Txt>
            <Txt tabular variant="footnote" weight={700}>
              {pending ? copy.loading : formatPercent(share.percent, lang)}
            </Txt>
          </View>
          <View style={[styles.track, { backgroundColor: palette.dark ? palette.raised : palette.surface }]}>
            <View
              style={[
                styles.fill,
                { backgroundColor: palette.accent, width: `${Math.min(100, Math.max(0, share.percent ?? 0))}%` },
              ]}
            />
          </View>
        </View>
      ) : null}
      {card.pools.length === 0 ? (
        <Txt tone="tertiary" variant="footnote">
          {noData(lang)}
        </Txt>
      ) : (
        card.pools.map((pool, index) => {
          const lock = pool.address === null ? undefined : locks?.[pool.address]
          return (
            <View key={pool.address ?? `${pool.name}:${index}`} style={styles.pool}>
              {/* The exchange's name comes from the provider; its raw id never reaches the screen (B-09). */}
              <Txt numberOfLines={1} variant="subhead" weight={700}>
                {pool.name}
                {lock?.dexName ? ` · ${lock.dexName}` : ''}
              </Txt>
              <Txt tabular tone="secondary" variant="footnote">
                {poolFigures(pool, lock, copy, lang)}
              </Txt>
            </View>
          )
        })
      )}
    </>
  )
}

const styles = StyleSheet.create({
  bar: { gap: space[1] },
  barHead: { alignItems: 'center', flexDirection: 'row', gap: space[2] },
  details: { gap: space[3] },
  distribution: { gap: space[3] },
  dot: { borderRadius: 4, height: 8, width: 8 },
  fact: { flex: 1, gap: 2 },
  facts: { flexDirection: 'row', gap: space[3] },
  fill: { borderRadius: radius.pill, height: 8 },
  flex: { flex: 1 },
  headRow: { alignItems: 'center', flexDirection: 'row', gap: space[2] },
  holder: { alignItems: 'center', flexDirection: 'row', gap: space[3], minHeight: 28 },
  legend: { columnGap: space[4], flexDirection: 'row', flexWrap: 'wrap', rowGap: space[2] },
  legendItem: { alignItems: 'center', flexDirection: 'row', gap: space[2], width: '46%' },
  pool: { gap: 2, paddingTop: space[1] },
  rank: { width: 22 },
  section: { gap: space[2] + 2, padding: space[4] },
  stack: { borderRadius: radius.pill, flexDirection: 'row', gap: 2, height: 12, overflow: 'hidden' },
  track: { borderRadius: radius.pill, height: 8, overflow: 'hidden' },
  trend: { gap: space[2] },
})
