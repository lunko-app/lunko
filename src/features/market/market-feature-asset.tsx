import { useLocalSearchParams, useRouter } from 'expo-router'
import { type ReactNode, useState } from 'react'
import { Pressable, StyleSheet, View } from 'react-native'

import { getDeviceRolePolicy } from '@/core/device-role'
import { ChatUiLivingCard } from '@/features/chats/ui/chat-ui-living-card'
import { type MarketKind, useCoinPage } from '@/features/market/data-access/market-screen'
import { useTokenCard } from '@/features/market/data-access/token-card'
import { fiatPriceLine, useUsdRate } from '@/features/market/data-access/use-usd-rate'
import { MARKET_COPY } from '@/features/market/market-copy'
import { MARKET_SCREEN_COPY } from '@/features/market/market-screen-copy'
import { selectionKey, useReportShownQuote } from '@/features/market/ui/market-selection'
import { MarketUiLogo, MarketUiSource } from '@/features/market/ui/market-ui-parts'
import { MarketUiPriceChart } from '@/features/market/ui/market-ui-price-chart'
import { StockAsMoneyCard } from '@/features/market/ui/stock-as-money-card'
import { formatCompact, formatPrice } from '@/features/market/util/format-price'
import { useFeatures } from '@/features/my-lunko/data-access/features-store'
import { swapVisible } from '@/features/my-lunko/util/features'
import { type SavedAssetCardItem, useSavedVault } from '@/features/saved/data-access/saved-store'
import { SAVED_COPY } from '@/features/saved/saved-copy'
import { SaveAssetSheet } from '@/features/saved/ui/save-asset-sheet'
import { useCurrency } from '@/i18n/currency-store'
import { type UiLanguage, useCopy, useUiLanguage } from '@/i18n/language'
import { Button, IconButton } from '@/ui/button'
import { radius, space, usePalette } from '@/ui/look'
import { InfoButton } from '@/ui/sheet'
import { Card, Screen, SectionTitle } from '@/ui/surface'
import { Txt } from '@/ui/text'

// An asset page: the chart and its readout, buy and sell, the numbers and,
// for a Solana token, the Living Card's risk signals. Every number keeps its source and "as of".

/** Wrapped SOL: SOL itself has no issuer, holders or pools to read signals from. */
const WRAPPED_SOL = 'So11111111111111111111111111111111111111112'

export type AssetParams = {
  id?: string
  image?: string
  kind?: string
  mint?: string
  name?: string
  symbol?: string
  ticker?: string
}

/**
 * A computer keeps the chosen asset out of the address: `params` replaces the address's own, `onBack`
 * replaces going back, and `back: false` leaves the button out where the asset sits beside the list;
 * `stockNote: false` where that list already shows the stocks' line.
 */
export function MarketFeatureAsset({
  back = true,
  onBack,
  params: given,
  stockNote = true,
}: { back?: boolean; onBack?: () => void; params?: AssetParams; stockNote?: boolean } = {}) {
  const local = useLocalSearchParams<AssetParams>()
  const params = given ?? local
  const kind: MarketKind = params.kind === 'token' || params.kind === 'stock' ? params.kind : 'coin'
  const id = params.id ?? ''
  const coin = useCoinPage(kind === 'coin' && id ? id : null)
  const page = coin.data?.data ?? null
  const mint = params.mint ?? page?.mint ?? (kind === 'coin' ? null : id || null)
  const symbol = page?.symbol ?? params.ticker ?? params.symbol ?? ''
  const name = page?.name ?? params.name ?? symbol

  return (
    <AssetScreen
      back={back}
      onBack={onBack}
      image={page?.image ?? params.image ?? null}
      kind={kind}
      mint={mint}
      name={name}
      rank={page?.rank ?? null}
      symbol={symbol}
    >
      {kind === 'coin' ? (
        <CoinBody
          coin={coin}
          id={id}
          image={page?.image ?? params.image ?? null}
          mint={mint}
          name={name}
          symbol={symbol}
        />
      ) : mint ? (
        <TokenBody
          id={id}
          image={params.image ?? null}
          kind={kind}
          mint={mint}
          name={name}
          stockNote={stockNote}
          symbol={symbol}
        />
      ) : null}
    </AssetScreen>
  )
}

function AssetScreen({
  back,
  onBack,
  children,
  image,
  kind,
  mint,
  name,
  rank,
  symbol,
}: {
  back: boolean
  onBack?: () => void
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
          {back ? (
            <IconButton accessibilityLabel={copy.back} icon="caret-left" onPress={onBack ?? (() => router.back())} />
          ) : null}
          <View style={styles.flex} />
          {/* The address and the network live under (i), never on the page itself. */}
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
  image,
  mint,
  name,
  symbol,
}: {
  coin: ReturnType<typeof useCoinPage>
  id: string
  image: string | null
  mint: string | null
  name: string
  symbol: string
}) {
  const copy = useCopy(MARKET_SCREEN_COPY)
  const lang = useUiLanguage()
  const currency = useCurrency()
  const rate = useUsdRate(currency)
  const answer = coin.data
  // Beside the list, the coin's row shows these very figures: one price on the screen.
  useReportShownQuote(selectionKey('coin', id), answer?.data.priceUsd ?? null, answer?.data.change['24h'] ?? null)
  if (!answer) {
    if (coin.isError || coin.data === null) return <Unavailable onRetry={() => void coin.refetch()} />
    return <PriceSkeleton />
  }
  const page = answer.data
  const fiat = fiatPriceLine(page.priceUsd, rate, currency, lang)
  return (
    <>
      {/* The big figure is the chart's readout: the range, the metric and a finger change it. */}
      <MarketUiPriceChart
        asset={{ id, kind: 'coin', mint }}
        dayChange={page.change['24h']}
        price={page.priceUsd}
        fiat={fiat}
      />
      <Trade
        coinId={id}
        image={page.image ?? image}
        kind="coin"
        mint={mint}
        name={page.name || name}
        priceUsd={page.priceUsd}
        symbol={symbol}
      />
      <SectionTitle>{copy.stats}</SectionTitle>
      {/* What the chart's tabs already show comes after what only this card says. */}
      <Stats
        rows={[
          [copy.fdv, formatCompact(page.fdv, lang)],
          [copy.circulating, supplyText(page.supply.circulating, symbol, lang, copy.noData)],
          [copy.marketCap, formatCompact(page.marketCap, lang)],
          [copy.volume24h, formatCompact(page.volume24h, lang)],
          [copy.high24h, formatPrice(page.high24h, lang)],
          [copy.low24h, formatPrice(page.low24h, lang)],
          [copy.rank, page.rank !== null ? `#${page.rank}` : copy.noData],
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

function TokenBody({
  id,
  image,
  kind,
  mint,
  name,
  stockNote,
  symbol,
}: {
  id: string
  image: string | null
  kind: MarketKind
  mint: string
  name: string
  stockNote: boolean
  symbol: string
}) {
  const copy = useCopy(MARKET_SCREEN_COPY)
  const lang = useUiLanguage()
  const token = useTokenCard(mint)
  const card = token.data
  // Beside the list, the asset's row shows these very figures: one price on the screen.
  useReportShownQuote(selectionKey(kind, id), card?.priceUsd ?? null, card?.change24hPercent ?? null)
  const currency = useCurrency()
  const fiat = fiatPriceLine(card?.priceUsd ?? null, useUsdRate(currency), currency, lang)
  const resolvedImage = card?.imageUrl ?? image
  const resolvedName = card?.name || name || symbol
  const resolvedSymbol = card?.symbol || symbol
  return (
    <>
      {token.isError && !card ? <Unavailable onRetry={() => void token.refetch()} /> : null}
      <MarketUiPriceChart
        asset={{ kind: 'token', mint }}
        dayChange={card?.change24hPercent ?? null}
        price={card?.priceUsd ?? null}
        fiat={fiat}
      />
      {kind === 'stock' ? (
        <StockAsMoneyCard
          image={resolvedImage}
          mint={mint}
          name={resolvedName}
          priceUsd={card?.priceUsd ?? null}
          symbol={resolvedSymbol}
        />
      ) : (
        <Trade
          image={resolvedImage}
          kind={kind}
          mint={mint}
          name={resolvedName}
          priceUsd={card?.priceUsd ?? null}
          symbol={resolvedSymbol}
        />
      )}
      {kind === 'stock' && stockNote ? (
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

/** Buy and sell open the swap screen; the asset needs a Solana mint, and Swap must be on. */
function Trade({
  coinId,
  image,
  kind,
  mint,
  name,
  priceUsd,
  symbol,
}: {
  coinId?: string | null
  image?: string | null
  kind: MarketKind
  mint: string | null
  name: string
  priceUsd: number | null
  symbol: string
}) {
  const copy = useCopy(MARKET_SCREEN_COPY)
  const savedCopy = useCopy(SAVED_COPY)
  const router = useRouter()
  const features = useFeatures()
  const savedVault = useSavedVault()
  const [saveOpen, setSaveOpen] = useState(false)

  const saveKey = mint ?? coinId ?? ''
  const existingSaved =
    savedVault.items.find((item): item is SavedAssetCardItem => item.kind === 'asset' && item.mint === saveKey) ?? null

  // Buy and sell sign with the wallet on this device; a computer holds no money key, so it offers neither.
  const holdsMoneyKeys = getDeviceRolePolicy().canHoldMoneyKeys
  const canSwap = swapVisible(features) && holdsMoneyKeys
  if (!canSwap && !saveKey) return null
  if (!holdsMoneyKeys) {
    // A computer: no trade line at all, and keeping the asset in Saved is its action, in words.
    return (
      <>
        <View style={styles.trade}>
          <Button icon="bookmark-simple" kind="secondary" onPress={() => setSaveOpen(true)}>
            {existingSaved ? savedCopy.actions.saved : savedCopy.actions.saveCard}
          </Button>
        </View>
        <SaveAssetSheet
          assetKind={kind}
          coinId={coinId}
          existing={existingSaved}
          image={image}
          mint={saveKey}
          name={name}
          onClose={() => setSaveOpen(false)}
          open={saveOpen}
          priceUsd={priceUsd}
          symbol={symbol}
        />
      </>
    )
  }
  if (!mint) {
    return (
      <>
        <View style={styles.trade}>
          <Txt style={styles.flex} tone="secondary" variant="footnote">
            {copy.cantTrade}
          </Txt>
          {saveKey ? (
            <IconButton
              accessibilityLabel={existingSaved ? savedCopy.actions.saved : savedCopy.actions.saveCard}
              icon="bookmark-simple"
              onPress={() => setSaveOpen(true)}
            />
          ) : null}
        </View>
        {saveKey ? (
          <SaveAssetSheet
            assetKind={kind}
            coinId={coinId}
            existing={existingSaved}
            image={image}
            mint={saveKey}
            name={name}
            onClose={() => setSaveOpen(false)}
            open={saveOpen}
            priceUsd={priceUsd}
            symbol={symbol}
          />
        ) : null}
      </>
    )
  }
  const go = (side: 'buy' | 'sell') => router.push({ params: { kind, mint, side, symbol }, pathname: '/swap' })
  return (
    <>
      <View style={styles.trade}>
        {canSwap ? (
          <>
            <Button icon="plus" kind="money" onPress={() => go('buy')} style={styles.flex}>
              {copy.buy}
            </Button>
            <Button kind="secondary" onPress={() => go('sell')} style={styles.flex}>
              {copy.sell}
            </Button>
          </>
        ) : null}
        <IconButton
          accessibilityLabel={existingSaved ? savedCopy.actions.saved : savedCopy.actions.saveCard}
          icon="bookmark-simple"
          onPress={() => setSaveOpen(true)}
        />
      </View>
      <SaveAssetSheet
        assetKind={kind}
        coinId={coinId}
        existing={existingSaved}
        image={image}
        mint={mint}
        name={name}
        onClose={() => setSaveOpen(false)}
        open={saveOpen}
        priceUsd={priceUsd}
        symbol={symbol}
      />
    </>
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
