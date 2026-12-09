import { useLocalSearchParams, useRouter } from 'expo-router'
import { type ReactNode, useState } from 'react'
import { Pressable, StyleSheet, View } from 'react-native'

import { ChatUiLivingCard } from '@/features/chats/ui/chat-ui-living-card'
import { type CoinPage, type MarketKind, useCoinPage } from '@/features/market/data-access/market-screen'
import { useTokenCard } from '@/features/market/data-access/token-card'
import { MARKET_COPY } from '@/features/market/market-copy'
import { MARKET_SCREEN_COPY } from '@/features/market/market-screen-copy'
import { MarketUiChange, MarketUiLogo, MarketUiSource } from '@/features/market/ui/market-ui-parts'
import { MarketUiPriceChart } from '@/features/market/ui/market-ui-price-chart'
import { formatCompact, formatPrice } from '@/features/market/util/format-price'
import { useFeatures } from '@/features/my-lunko/data-access/features-store'
import { swapVisible } from '@/features/my-lunko/util/features'
import { formatUahIn } from '@/features/pay/ui/pay-ui-parts'
import { type UiLanguage, useCopy, useUiLanguage } from '@/i18n/language'
import { Button, IconButton } from '@/ui/button'
import { radius, space, usePalette } from '@/ui/look'
import { InfoButton } from '@/ui/sheet'
import { Card, Screen, SectionTitle } from '@/ui/surface'
import { Txt } from '@/ui/text'

// An asset page (P-15, P-17): the price with its change, the chart, buy and sell, the numbers and,
// for a Solana token, the Living Card's risk signals. Every number keeps its source and "as of".

/** Wrapped SOL: SOL itself has no issuer, holders or pools to read signals from. */
const WRAPPED_SOL = 'So11111111111111111111111111111111111111112'

type AssetParams = {
  id?: string
  image?: string
  kind?: string
  mint?: string
  name?: string
  symbol?: string
  ticker?: string
}

export function MarketFeatureAsset() {
  const params = useLocalSearchParams<AssetParams>()
  const kind: MarketKind = params.kind === 'token' || params.kind === 'stock' ? params.kind : 'coin'
  const id = params.id ?? ''
  const coin = useCoinPage(kind === 'coin' && id ? id : null)
  const page = coin.data?.data ?? null
  const mint = params.mint ?? page?.mint ?? (kind === 'coin' ? null : id || null)
  const symbol = page?.symbol ?? params.ticker ?? params.symbol ?? ''
  const name = page?.name ?? params.name ?? symbol

  return (
    <AssetScreen
      image={page?.image ?? params.image ?? null}
      kind={kind}
      mint={mint}
      name={name}
      rank={page?.rank ?? null}
      symbol={symbol}
    >
      {kind === 'coin' ? (
        <CoinBody coin={coin} id={id} mint={mint} symbol={symbol} />
      ) : mint ? (
        <TokenBody kind={kind} mint={mint} symbol={symbol} />
      ) : null}
    </AssetScreen>
  )
}

function AssetScreen({
  children,
  image,
  kind,
  mint,
  name,
  rank,
  symbol,
}: {
  children: ReactNode
  image: string | null
  kind: MarketKind
  mint: string | null
  name: string
  rank: number | null
  symbol: string
}) {
  const copy = useCopy(MARKET_SCREEN_COPY)
  const marketCopy = useCopy(MARKET_COPY)
  const router = useRouter()
  const subtitle =
    kind === 'stock' ? copy.stockTitle(symbol) : rank !== null ? `#${rank} · ${symbol}` : `${symbol} · Solana`
  return (
    <Screen
      header={
        <View style={styles.header}>
          <IconButton accessibilityLabel={copy.back} icon="caret-left" onPress={() => router.back()} />
          <View style={styles.flex} />
          {/* The address and the network live under (i), never on the page itself (B-09). */}
          {mint ? (
            <InfoButton
              rows={[
                { label: marketCopy.network, value: 'Solana' },
                { label: marketCopy.tokenAddress, value: mint },
              ]}
              title={marketCopy.aboutToken}
            />
          ) : null}
        </View>
      }
    >
      <View style={styles.hero}>
        <MarketUiLogo image={image} seed={mint ?? name} size={52} symbol={symbol || name} />
        <View style={styles.flex}>
          <Txt accessibilityRole="header" numberOfLines={2} variant="title2">
            {name}
          </Txt>
          <Txt numberOfLines={1} tone="secondary" variant="subhead">
            {subtitle}
          </Txt>
        </View>
      </View>
      {children}
    </Screen>
  )
}

function CoinBody({
  coin,
  id,
  mint,
  symbol,
}: {
  coin: ReturnType<typeof useCoinPage>
  id: string
  mint: string | null
  symbol: string
}) {
  const copy = useCopy(MARKET_SCREEN_COPY)
  const lang = useUiLanguage()
  const answer = coin.data
  if (!answer) {
    if (coin.isError || coin.data === null) return <Unavailable onRetry={() => void coin.refetch()} />
    return <PriceSkeleton />
  }
  const page = answer.data
  return (
    <>
      <PriceBlock
        change={page.change['24h']}
        price={page.priceUsd}
        // Below a kopiyka the estimate would read "≈ 0,00 ₴": no line beats a wrong one.
        uah={page.priceUah !== null && page.priceUah >= 0.01 ? formatUahIn(page.priceUah, lang) : null}
      />
      <Card>
        <MarketUiPriceChart asset={{ id, kind: 'coin' }} dayChange={page.change['24h']} />
      </Card>
      <Trade kind="coin" mint={mint} symbol={symbol} />
      <Changes page={page} />
      <SectionTitle>{copy.stats}</SectionTitle>
      <Stats
        rows={[
          [copy.marketCap, formatCompact(page.marketCap, lang)],
          [copy.volume24h, formatCompact(page.volume24h, lang)],
          [copy.high24h, formatPrice(page.high24h, lang)],
          [copy.low24h, formatPrice(page.low24h, lang)],
          [copy.fdv, formatCompact(page.fdv, lang)],
          [copy.rank, page.rank !== null ? `#${page.rank}` : copy.noData],
          [copy.circulating, supplyText(page.supply.circulating, symbol, lang, copy.noData)],
          [copy.maxSupply, supplyText(page.supply.max, symbol, lang, copy.noData)],
        ]}
      />
      {mint && mint !== WRAPPED_SOL ? <Signals mint={mint} /> : null}
      {/* The provider writes descriptions in English only: a page in Ukrainian does not mix languages. */}
      {page.description && lang === 'en' ? <About text={page.description} /> : null}
      <Footer asOf={answer.asOf} attribution={answer.attribution} stale={answer.stale} />
    </>
  )
}

function TokenBody({ kind, mint, symbol }: { kind: MarketKind; mint: string; symbol: string }) {
  const copy = useCopy(MARKET_SCREEN_COPY)
  const lang = useUiLanguage()
  const token = useTokenCard(mint)
  const card = token.data
  return (
    <>
      {card ? (
        <PriceBlock change={card.change24hPercent} price={card.priceUsd} uah={null} />
      ) : token.isError ? (
        <Unavailable onRetry={() => void token.refetch()} />
      ) : (
        <PriceSkeleton />
      )}
      <Card>
        <MarketUiPriceChart asset={{ kind: 'token', mint }} dayChange={card?.change24hPercent ?? null} />
      </Card>
      <Trade kind={kind} mint={mint} symbol={symbol} />
      {kind === 'stock' ? (
        <Txt tone="secondary" variant="footnote">
          {copy.stockNote}
        </Txt>
      ) : null}
      {card ? (
        <>
          <SectionTitle>{copy.stats}</SectionTitle>
          {/* Liquidity is not repeated here: the card below gives it once, with what it counts. */}
          <Stats
            rows={[
              [copy.marketCap, formatCompact(card.marketCapUsd, lang)],
              [copy.volume24h, formatCompact(card.volume24hUsd, lang)],
            ]}
          />
        </>
      ) : null}
      <Signals mint={mint} />
      <Txt tone="tertiary" variant="footnote">
        {copy.notAdvice}
      </Txt>
    </>
  )
}

function PriceBlock({ change, price, uah }: { change: number | null; price: number | null; uah: string | null }) {
  const copy = useCopy(MARKET_SCREEN_COPY)
  const lang = useUiLanguage()
  return (
    <View style={styles.price}>
      <Txt tabular variant="display">
        {formatPrice(price, lang)}
      </Txt>
      <View style={styles.changeLine}>
        <MarketUiChange value={change} variant="callout" />
        <Txt numberOfLines={1} tone="secondary" variant="callout">
          {copy.in24h}
        </Txt>
        {uah ? (
          <Txt tabular tone="tertiary" variant="callout">
            {`· ${uah}`}
          </Txt>
        ) : null}
      </View>
    </View>
  )
}

/** Buy and sell open the swap screen; the asset needs a Solana mint, and Swap must be on (P-14 (7)). */
function Trade({ kind, mint, symbol }: { kind: MarketKind; mint: string | null; symbol: string }) {
  const copy = useCopy(MARKET_SCREEN_COPY)
  const router = useRouter()
  const features = useFeatures()
  if (!swapVisible(features)) return null
  if (!mint) {
    return (
      <Txt tone="secondary" variant="footnote">
        {copy.cantTrade}
      </Txt>
    )
  }
  const go = (side: 'buy' | 'sell') => router.push({ params: { kind, mint, side, symbol }, pathname: '/swap' })
  return (
    <View style={styles.trade}>
      <Button icon="plus" kind="money" onPress={() => go('buy')} style={styles.flex}>
        {copy.buy}
      </Button>
      <Button kind="secondary" onPress={() => go('sell')} style={styles.flex}>
        {copy.sell}
      </Button>
    </View>
  )
}

const CHANGE_KEYS = ['1h', '24h', '7d', '30d', '1y'] as const

function Changes({ page }: { page: CoinPage }) {
  const copy = useCopy(MARKET_SCREEN_COPY)
  const palette = usePalette()
  return (
    <View style={styles.changes}>
      {CHANGE_KEYS.map((key) => (
        <View key={key} style={[styles.changeCell, { backgroundColor: palette.sunken }]}>
          <Txt adjustsFontSizeToFit minimumFontScale={0.75} numberOfLines={1} tone="tertiary" variant="caption">
            {copy.changeLabels[key]}
          </Txt>
          <MarketUiChange compact value={page.change[key]} />
        </View>
      ))}
    </View>
  )
}

function Stats({ rows }: { rows: [string, string][] }) {
  return (
    <Card style={styles.stats}>
      {rows.map(([label, value]) => (
        <View key={label} style={styles.stat}>
          <Txt numberOfLines={1} tone="secondary" variant="footnote">
            {label}
          </Txt>
          <Txt numberOfLines={1} tabular variant="bodyStrong">
            {value}
          </Txt>
        </View>
      ))}
    </Card>
  )
}

function Signals({ mint }: { mint: string }) {
  const copy = useCopy(MARKET_SCREEN_COPY)
  return (
    <>
      <SectionTitle>{copy.riskTitle}</SectionTitle>
      <ChatUiLivingCard layout="asset" mint={mint} />
    </>
  )
}

function About({ text }: { text: string }) {
  const copy = useCopy(MARKET_SCREEN_COPY)
  const [open, setOpen] = useState(false)
  return (
    <>
      <SectionTitle>{copy.about}</SectionTitle>
      <Pressable accessibilityRole="button" accessibilityState={{ expanded: open }} onPress={() => setOpen(!open)}>
        <Txt numberOfLines={open ? undefined : 4} tone="secondary" variant="body">
          {text}
        </Txt>
        {open ? null : (
          <Txt tone="accent" variant="subhead">
            {copy.readMore}
          </Txt>
        )}
      </Pressable>
    </>
  )
}

function Footer({
  asOf,
  attribution,
  stale,
}: {
  asOf: string
  attribution: { text: string; url: string }[]
  stale: boolean
}) {
  const copy = useCopy(MARKET_SCREEN_COPY)
  return (
    <View style={styles.footer}>
      <MarketUiSource asOf={asOf} attribution={attribution} stale={stale} />
      <Txt tone="tertiary" variant="footnote">
        {copy.notAdvice}
      </Txt>
    </View>
  )
}

function Unavailable({ onRetry }: { onRetry: () => void }) {
  const copy = useCopy(MARKET_SCREEN_COPY)
  return (
    <Card style={styles.problem}>
      <Txt tone="secondary" variant="body">
        {copy.unavailable}
      </Txt>
      <Button icon="arrow-clockwise" kind="secondary" onPress={onRetry} size="small">
        {copy.tryAgain}
      </Button>
    </Card>
  )
}

function PriceSkeleton() {
  const palette = usePalette()
  return (
    <View accessibilityElementsHidden style={styles.price}>
      <View style={[styles.ghost, { backgroundColor: palette.sunken, height: 40, width: '55%' }]} />
      <View style={[styles.ghost, { backgroundColor: palette.sunken, height: 18, width: '35%' }]} />
    </View>
  )
}

function supplyText(value: number | null, symbol: string, lang: UiLanguage, noData: string): string {
  return value === null ? noData : `${formatCompact(value, lang, false)} ${symbol}`
}

const styles = StyleSheet.create({
  changeCell: {
    alignItems: 'center',
    borderRadius: radius.sm,
    flex: 1,
    gap: 2,
    paddingHorizontal: space[1],
    paddingVertical: space[2],
  },
  changeLine: { alignItems: 'center', columnGap: space[2], flexDirection: 'row', flexWrap: 'wrap' },
  changes: { flexDirection: 'row', gap: space[2] },
  flex: { flex: 1 },
  footer: { gap: space[2] },
  ghost: { borderRadius: radius.sm, opacity: 0.7 },
  header: { alignItems: 'center', flexDirection: 'row', gap: space[2], paddingTop: space[2] },
  hero: { alignItems: 'center', flexDirection: 'row', gap: space[3] },
  price: { gap: space[1] },
  problem: { gap: space[3] },
  stat: { flexBasis: '45%', flexGrow: 1, gap: 2 },
  stats: { columnGap: space[4], flexDirection: 'row', flexWrap: 'wrap', rowGap: space[4] },
  trade: { flexDirection: 'row', gap: space[3] },
})
