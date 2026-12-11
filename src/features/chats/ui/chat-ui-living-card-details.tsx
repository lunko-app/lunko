import { useState } from 'react'
import { StyleSheet, View } from 'react-native'

import { MARKET_COPY, type MarketCopy } from '@/features/market/market-copy'
import { olderAsOf } from '@/features/market/data-access/market-edge'
import type { PoolTradesData } from '@/features/market/data-access/pool-trades'
import type { TokenCardData, TokenPool } from '@/features/market/data-access/token-card'
import { type UsdRate, useUsdRate } from '@/features/market/data-access/use-usd-rate'
import { formatCardCompact } from '@/features/market/util/card-currency'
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
  noData,
} from '@/features/market/util/format'
import { holderConcentration, liquidityOf } from '@/features/market/util/risk-signals'
import { holdersChange } from '@/features/market/util/holders-chart'
import type { FiatCurrency } from '@/i18n/currency'
import { useCurrency } from '@/i18n/currency-store'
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

/**
 * \`marketCap\` is off where the page around the card already shows it (an asset page): the market cap
 * is shown once, from one source.
 */
export function ChatUiLivingCardDetails({
  card,
  marketCap = true,
  trades = null,
}: {
  card: TokenCardData
  marketCap?: boolean
  trades?: PoolTradesData | null
}) {
  const copy = useCopy(MARKET_COPY)
  const lang = useUiLanguage()
  const currency = useCurrency()
  const rate = useUsdRate(currency)
  const [range, setRange] = useState<HoldersRange>('7')
  // The card brings the holder list its top-10 signal read; only a card without it asks again.
  const fetched = useTopHolders(card.mint, card.pools, card.holderList === null)
  const holders = card.holderList ?? fetched.data
  const holdersPending = card.holderList === null && fetched.isPending
  const chart = useHoldersChart(card.mint, range)
  const locks = usePoolLocks(card.pools)
  // Holder and lock data can be older than the card's prices: then the section says so.
  const detailsAsOf = [holders?.asOf, chart.data?.asOf, locks.data?.asOf]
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
        <ExcludedShares card={card} copy={copy} lang={lang} />
      </Well>

      {/* A block with nothing to show is left out rather than shown empty. */}
      {holdersPending || (holders?.holders.length ?? 0) > 0 ? (
        <Well style={styles.section}>
          <LargestHolders copy={copy} holders={holders?.holders ?? []} lang={lang} pending={holdersPending} />
        </Well>
      ) : null}

      <Well style={styles.section}>
        <LiquiditySection
          card={card}
          copy={copy}
          currency={currency}
          lang={lang}
          locks={locks.data?.pools}
          pending={locks.isLoading}
          rate={rate}
          trades={trades}
        />
      </Well>

      <View style={styles.facts}>
        {marketCap ? (
          <Fact label={copy.marketCap} value={formatCardCompact(card.marketCapUsd, currency, rate, lang)} />
        ) : null}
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

/**
 * One stacked bar of the holder distribution (top 10 · 11–20 · 21–40 · everyone else) with a legend,
 * one line each. The bar counts every holder: when the top-10 signal counts only ordinary holders,
 * the legend says "all holders", so the two numbers on the card never read as one.
 */
function Distribution({ card, copy, lang }: { card: TokenCardData; copy: MarketCopy; lang: UiLanguage }) {
  const palette = usePalette()
  const { ordinary } = holderConcentration(card)
  const parts = [
    {
      color: palette.accents.iris.fill,
      label: ordinary ? copy.distribution.top10All : copy.distribution.top10,
      value: card.holders.top10,
    },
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

/**
 * What the top-10 signal left out among the listed holders (calibration v0.2): pools and exchanges,
 * the issuer of a regulated token, burned tokens, each on its own line when it holds anything. It
 * shows why the signal's top 10 can be lower than the distribution's, which counts every holder.
 */
function ExcludedShares({ card, copy, lang }: { card: TokenCardData; copy: MarketCopy; lang: UiLanguage }) {
  const { excluded } = holderConcentration(card)
  if (excluded === null) return null
  const rows = [
    { label: copy.excluded.poolsAndExchanges, value: excluded.poolsAndExchanges },
    { label: copy.excluded.issuer, value: excluded.issuer },
    { label: copy.excluded.burned, value: excluded.burned },
  ].filter((row) => row.value > 0)
  if (rows.length === 0) return null
  return (
    <View style={styles.excluded}>
      {rows.map((row) => (
        <View key={row.label} style={styles.excludedRow}>
          <Txt numberOfLines={1} style={styles.flex} tone="secondary" variant="footnote">
            {row.label}
          </Txt>
          <Txt tabular variant="footnote" weight={700}>
            {formatPercent(row.value, lang)}
          </Txt>
        </View>
      ))}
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
              {'kind' in holder.label ? copy.holderKinds[holder.label.kind] : holder.label.name}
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

function poolFigures(
  pool: TokenPool,
  lock: PoolLock | undefined,
  copy: MarketCopy,
  currency: FiatCurrency,
  rate: UsdRate | null,
  lang: UiLanguage,
): string {
  // A pool's figure is its SOL, USDC or USDT, the same measure as the total above it. A figure the
  // answer does not have is left out, never shown as "No data" in the middle of a line (Seeker, 08.12).
  const figures = [
    pool.money === null ? null : `${pool.money.symbol} ${formatCardCompact(pool.money.usd, currency, rate, lang)}`,
    pool.volume24hUsd === null
      ? null
      : `${copy.volume24h} ${formatCardCompact(pool.volume24hUsd, currency, rate, lang)}`,
    pool.buys24h === null ? null : `${copy.buys} ${formatCount(pool.buys24h, lang)}`,
    pool.sells24h === null ? null : `${copy.sells} ${formatCount(pool.sells24h, lang)}`,
    lock === undefined || lock.lockedPercent === null
      ? null
      : `${copy.locked} ${formatPercent(lock.lockedPercent, lang)}`,
  ]
  return figures.filter((figure): figure is string => figure !== null).join(' · ')
}

function LiquiditySection({
  card,
  copy,
  currency,
  lang,
  locks,
  pending,
  rate,
  trades,
}: {
  card: TokenCardData
  copy: MarketCopy
  currency: FiatCurrency
  lang: UiLanguage
  locks: Record<string, PoolLock> | undefined
  pending: boolean
  rate: UsdRate | null
  trades: PoolTradesData | null
}) {
  const palette = usePalette()
  const share = lockedShare(card.pools, locks)
  // One measure for the total and for each pool, the same as the risk signal's: SOL, USDC and USDT
  // against the token, from the pools' composition; without it, no data.
  const money = liquidityOf(card).usd
  const total = money === null ? noData(lang) : copy.liquidityMoney(formatCardCompact(money, currency, rate, lang))

  return (
    <>
      <View style={styles.headRow}>
        <Txt accessibilityRole="header" style={styles.flex} variant="callout">
          {copy.liquidity}
        </Txt>
        <InfoButton body={`${copy.liquidityMoneyInfo} ${copy.liquidityInfo}`} size={18} title={copy.liquidity} />
      </View>
      <Txt tabular variant="subhead">
        {total}
      </Txt>
      <Txt tabular tone="secondary" variant="footnote">
        {`${copy.volume24h} ${formatCardCompact(card.volume24hUsd, currency, rate, lang)}`}
      </Txt>
      {trades && trades.volumeBased && trades.buyVolumeUsd !== null && trades.sellVolumeUsd !== null ? (
        <Txt tabular tone="secondary" variant="footnote">
          {copy.check.tradesVolumeInfo(
            trades.tradeCount,
            formatCardCompact(trades.buyVolumeUsd, currency, rate, lang),
            formatCardCompact(trades.sellVolumeUsd, currency, rate, lang),
          )}
        </Txt>
      ) : null}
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
          const figures = poolFigures(pool, lock, copy, currency, rate, lang)
          return (
            <View key={pool.address ?? `${pool.name}:${index}`} style={styles.pool}>
              {/* The exchange's name comes from the provider; its raw id never reaches the screen (B-09). */}
              <Txt numberOfLines={1} variant="subhead" weight={700}>
                {pool.name}
                {lock?.dexName ? ` · ${lock.dexName}` : ''}
              </Txt>
              {figures === '' ? null : (
                <Txt tabular tone="secondary" variant="footnote">
                  {figures}
                </Txt>
              )}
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
  excluded: { gap: space[1] },
  excludedRow: { alignItems: 'center', flexDirection: 'row', gap: space[2] },
  fact: { flex: 1, gap: 2 },
  facts: { flexDirection: 'row', gap: space[3] },
  fill: { borderRadius: radius.pill, height: 8 },
  flex: { flex: 1 },
  headRow: { alignItems: 'center', flexDirection: 'row', gap: space[2] },
  holder: { alignItems: 'center', flexDirection: 'row', gap: space[3], minHeight: 28 },
  legend: { gap: space[2] },
  legendItem: { alignItems: 'center', flexDirection: 'row', gap: space[2] },
  pool: { gap: 2, paddingTop: space[1] },
  rank: { width: 22 },
  section: { gap: space[2] + 2, padding: space[4] },
  stack: { borderRadius: radius.pill, flexDirection: 'row', gap: 2, height: 12, overflow: 'hidden' },
  track: { borderRadius: radius.pill, height: 8, overflow: 'hidden' },
  trend: { gap: space[2] },
})
