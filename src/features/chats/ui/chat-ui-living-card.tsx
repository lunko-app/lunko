import { useRouter } from 'expo-router'
import { useState } from 'react'
import { Pressable, StyleSheet, View } from 'react-native'

import { openExternal } from '@/core/open-external'
import { CHATS_COPY } from '@/features/chats/chats-copy'
import { CARD_HEAD_LOGO, cardRows } from '@/features/chats/ui/chat-ui-card-head'
import { ChatUiLivingCardDetails } from '@/features/chats/ui/chat-ui-living-card-details'
import { ChatUiMiniChart } from '@/features/chats/ui/chat-ui-mini-chart'
import { useCardExplanation } from '@/features/market/data-access/ai-explain'
import { isHeavySellPressure, type PoolTradesData, usePoolTrades } from '@/features/market/data-access/pool-trades'
import { type TokenCardData, useTokenCard } from '@/features/market/data-access/token-card'
import { useUsdRate } from '@/features/market/data-access/use-usd-rate'
import { MARKET_COPY, type MarketCopy } from '@/features/market/market-copy'
import { MARKET_SCREEN_COPY } from '@/features/market/market-screen-copy'
import { MarketUiLogo } from '@/features/market/ui/market-ui-parts'
import { changeTone, LEVEL_ICON, levelTone, STATE_ICON, stateTone } from '@/features/market/ui/market-ui-tones'
import { cardMoneyMeta, formatCardCompact, formatCardPrice } from '@/features/market/util/card-currency'
import { formatChange, formatClock } from '@/features/market/util/format'
import { TOKENIZED_STOCKS } from '@/features/market/util/regulated-issuers'
import {
  cardFigures,
  cardState,
  cardStateText,
  liquidityOf,
  type RiskSignal,
  riskSignals,
  signalRows,
} from '@/features/market/util/risk-signals'
import { useFeatures } from '@/features/my-lunko/data-access/features-store'
import { swapVisible } from '@/features/my-lunko/util/features'
import { type SavedAssetCardItem, useSavedVault } from '@/features/saved/data-access/saved-store'
import { SAVED_COPY } from '@/features/saved/saved-copy'
import { SaveAssetSheet } from '@/features/saved/ui/save-asset-sheet'
import type { OpenerTab } from '@/features/wallet/util/opener-tab'
import { useCurrency } from '@/i18n/currency-store'
import { useCopy, useUiLanguage } from '@/i18n/language'
import { Button } from '@/ui/button'
import { Icon } from '@/ui/icon'
import { KIT_COPY } from '@/ui/kit-copy'
import { radius, space, usePalette } from '@/ui/look'
import { LunkoMark } from '@/ui/mark'
import { InfoButton, Sheet } from '@/ui/sheet'
import { Card, Well } from '@/ui/surface'
import { Txt } from '@/ui/text'

// The Living Card: the asset's price in the person's currency,
// compact OHLCV mini-chart, Lunko's 2-sentence explanation (via Edge AI gateway with deterministic
// template fallback), recent pool buy/sell pressure, risk signals, and one-tap Buy / Send actions.
// The XMTP message carries only the asset id; every reader fetches fresh data through Lunko Edge.

// The (i) above keeps its 14 dp slop; the bookmark's own reaches up only 2 dp, so a tap takes the
// icon whose half it lands in.
// With the box (32 × 24) the bookmark takes a whole 48 × 48 touch; it reaches down, never up into the (i).
const SAVE_SLOP = { bottom: 22, left: 8, right: 8, top: 2 }

const WIDTH = {
  asset: { width: '100%' },
  chat: { alignSelf: 'flex-start', width: '92%' },
  screen: { width: '100%' },
} as const

/** Where each layout of the card is drawn: a chat, Lens, or an asset page inside Money. */
const OPENER: Record<keyof typeof WIDTH, OpenerTab | undefined> = { asset: undefined, chat: 'chats', screen: 'lunko' }

export function ChatUiLivingCard({
  layout = 'chat',
  mint,
  onSend,
}: {
  layout?: keyof typeof WIDTH
  mint: string
  /** Opens the chat's Send sheet when inside an accepted 1:1 conversation with a person. */
  onSend?: (mint: string) => void
}) {
  const query = useTokenCard(mint)
  const copy = useCopy(MARKET_COPY)
  const palette = usePalette()
  const width = WIDTH[layout]

  if (query.isPending) {
    return (
      <Card style={[width, styles.gap]}>
        <View style={styles.row}>
          <Icon color={palette.mood.think.text} filled name="sparkle" size={18} />
          <Txt color={palette.mood.think.text} variant="subhead">
            {copy.thinking}
          </Txt>
        </View>
      </Card>
    )
  }
  if (query.isError) {
    return (
      <Card style={[width, styles.gap]}>
        <Txt tone="secondary" variant="body">
          {copy.unavailable}
        </Txt>
        <Button icon="arrow-clockwise" kind="secondary" onPress={() => void query.refetch()} size="small">
          {copy.tryAgain}
        </Button>
      </Card>
    )
  }
  return (
    <LoadedCard card={query.data} header={layout !== 'asset'} onSend={onSend} opener={OPENER[layout]} width={width} />
  )
}

function LoadedCard({
  card,
  header,
  onSend,
  opener,
  width,
}: {
  card: TokenCardData
  header: boolean
  onSend?: (mint: string) => void
  /** The tab a Buy from this card returns to on Back: the chat, or Lens; none on an asset page in Money. */
  opener?: OpenerTab
  width: (typeof WIDTH)[keyof typeof WIDTH]
}) {
  const router = useRouter()
  const copy = useCopy(MARKET_COPY)
  const screenCopy = useCopy(MARKET_SCREEN_COPY)
  const chatsCopy = useCopy(CHATS_COPY)
  const savedCopy = useCopy(SAVED_COPY)
  const kitCopy = useCopy(KIT_COPY)
  const lang = useUiLanguage()
  const palette = usePalette()
  const currency = useCurrency()
  const rate = useUsdRate(currency)
  const features = useFeatures()
  const savedVault = useSavedVault()

  const [details, setDetails] = useState(false)
  const [showCalm, setShowCalm] = useState(false)
  const [aiInfoOpen, setAiInfoOpen] = useState(false)
  const [sendHintOpen, setSendHintOpen] = useState(false)
  const [saveSheetOpen, setSaveSheetOpen] = useState(false)

  const existingSaved =
    savedVault.items.find((item): item is SavedAssetCardItem => item.kind === 'asset' && item.mint === card.mint) ??
    null

  const signals = riskSignals(card, lang)
  const { allOk, folded: calm, open: attention, unchecked } = signalRows(signals)
  const state = cardState(signals)
  const tone = stateTone(palette, state)

  const tradesQuery = usePoolTrades(card)
  const trades = tradesQuery.data ?? null
  const explanation = useCardExplanation(card, signals, trades, lang)

  // Currency-converted face figures: labels come from `cardFigures`, USD amounts format in `currency`.
  const baseFigures = cardFigures(card, lang)
  const liquidityUsd = liquidityOf(card).usd
  const figures: { label: string; value: string }[] = []
  let figIdx = 0
  if (liquidityUsd !== null && baseFigures[figIdx]) {
    figures.push({
      label: baseFigures[figIdx].label,
      value: formatCardCompact(liquidityUsd, currency, rate, lang),
    })
    figIdx += 1
  }
  if (card.volume24hUsd !== null && baseFigures[figIdx]) {
    figures.push({
      label: baseFigures[figIdx].label,
      value: formatCardCompact(card.volume24hUsd, currency, rate, lang),
    })
    figIdx += 1
  }
  if (card.holders.count !== null && baseFigures[figIdx]) {
    figures.push(baseFigures[figIdx])
  }

  const change = card.change24hPercent
  const showSymbol = card.symbol && card.symbol.toLowerCase() !== card.name.toLowerCase()
  const meta = cardMoneyMeta(card, currency, rate)
  const canBuy = header && swapVisible(features)
  const canTapSend = header && features.money

  function handleBuy() {
    const kind = TOKENIZED_STOCKS.has(card.mint) ? 'stock' : 'token'
    router.push({
      params: { kind, mint: card.mint, side: 'buy', symbol: card.symbol || card.name, ...(opener ? { opener } : {}) },
      pathname: '/swap',
    })
  }

  function handleSend() {
    if (onSend) {
      onSend(card.mint)
      return
    }
    setSendHintOpen(true)
  }

  return (
    <Card style={[width, styles.gap]}>
      {header ? (
        <View style={cardRows.head}>
          <View style={cardRows.headMain}>
            <MarketUiLogo
              image={card.imageUrl ?? null}
              seed={card.mint}
              size={CARD_HEAD_LOGO}
              symbol={card.symbol || card.name}
            />
            <View style={cardRows.headTitle}>
              <View style={styles.titleText}>
                <Txt numberOfLines={2} variant="title3">
                  {card.name || copy.unnamedToken}
                </Txt>
                <Txt numberOfLines={1} tone="secondary" variant="footnote">
                  {showSymbol ? `${card.symbol} · Solana` : 'Solana'}
                </Txt>
              </View>
              {/* The address and the network live under (i), never on the card itself. Saving the card sits
                  right under the (i): the action row keeps its room for whole labels. Where the name and a
                  long price do not fit side by side, the price goes to the next line (cardRows). */}
              <View style={styles.titleTools}>
                <InfoButton
                  rows={[
                    { label: copy.network, value: 'Solana' },
                    { label: copy.tokenAddress, value: card.mint },
                  ]}
                  size={18}
                  title={copy.aboutToken}
                />
                {canBuy || canTapSend ? (
                  <Pressable
                    accessibilityLabel={existingSaved ? savedCopy.actions.saved : savedCopy.actions.saveCard}
                    accessibilityRole="button"
                    hitSlop={SAVE_SLOP}
                    onPress={() => setSaveSheetOpen(true)}
                    style={styles.saveTap}
                  >
                    <Icon
                      color={existingSaved ? palette.accentText : palette.text3}
                      filled={Boolean(existingSaved)}
                      name="bookmark-simple"
                      size={18}
                    />
                  </Pressable>
                ) : null}
              </View>
            </View>
          </View>
          <View style={cardRows.headPrice}>
            <Txt adjustsFontSizeToFit minimumFontScale={0.7} numberOfLines={1} tabular variant="title3">
              {formatCardPrice(card.priceUsd, currency, rate, lang)}
            </Txt>
            {change !== null ? (
              <View style={styles.row}>
                <Icon color={changeTone(palette, change).color} name={changeTone(palette, change).icon} size={14} />
                <Txt color={changeTone(palette, change).color} numberOfLines={1} tabular variant="footnote">
                  {`${formatChange(change, lang)} ${copy.in24h}`}
                </Txt>
              </View>
            ) : null}
          </View>
        </View>
      ) : null}

      {header ? <ChatUiMiniChart currency={currency} mint={card.mint} rate={rate} /> : null}

      <View style={[styles.state, { backgroundColor: tone.tint }]}>
        <Icon color={tone.text} filled name={STATE_ICON[state]} size={20} />
        <Txt color={tone.text} style={styles.flex} variant="callout">
          {cardStateText(state, lang)}
        </Txt>
        {/* Terms such as GT Score or honeypot get their plain meaning one tap away. */}
        <InfoButton
          body={copy.signalsBody}
          rows={signals.map((signal) => ({ label: signal.label, value: signal.note }))}
          title={copy.signalsTitle}
        />
      </View>

      {/* Lunko 2-sentence plain-language explanation (with the Lunko mark). */}
      <Well style={styles.summaryWell}>
        <View style={styles.summaryHead}>
          <LunkoMark size={16} />
          <Txt style={styles.flex} variant="caption" weight={700}>
            Lunko
          </Txt>
          {explanation.source === 'ai' ? (
            <View style={[styles.aiPill, { backgroundColor: palette.accentTint }]}>
              <Txt color={palette.accentText} numberOfLines={1} variant="caption" weight={700}>
                {copy.check.writtenByAi}
              </Txt>
            </View>
          ) : null}
          <Pressable
            accessibilityLabel={copy.check.aiInfoTitle}
            accessibilityRole="button"
            hitSlop={10}
            onPress={() => setAiInfoOpen(true)}
            style={styles.infoTap}
          >
            <Icon color={palette.text3} name="info" size={16} />
          </Pressable>
        </View>
        <Txt tone="secondary" variant="footnote">
          {explanation.text}
        </Txt>
      </Well>

      {figures.length > 0 ? (
        <View accessibilityLabel={explanation.text} accessible style={styles.figures}>
          {figures.map((figure) => (
            <View key={figure.label} style={styles.figure}>
              <Txt numberOfLines={2} tone="tertiary" variant="caption">
                {figure.label}
              </Txt>
              <Txt adjustsFontSizeToFit minimumFontScale={0.75} numberOfLines={1} tabular variant="title3">
                {figure.value}
              </Txt>
            </View>
          ))}
        </View>
      ) : null}

      {trades ? <TradesPressureBar copy={copy} currency={currency} lang={lang} rate={rate} trades={trades} /> : null}

      {/* Signals that need a look stay open; the ones that are OK fold into one line. */}
      <View style={styles.signals}>
        {attention.map((signal) => (
          <SignalRow key={signal.id} signal={signal} />
        ))}
        {calm.length > 0 ? (
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ expanded: showCalm }}
            onPress={() => setShowCalm((value) => !value)}
            style={({ pressed }) => [styles.signal, styles.fold, pressed ? { opacity: 0.6 } : null]}
          >
            <Icon color={levelTone(palette, 'ok').text} filled name={LEVEL_ICON.ok} size={18} />
            <Txt style={styles.flex} tone="secondary" variant="subhead">
              {allOk ? copy.calmAll(calm.length) : copy.calmMore(calm.length)}
            </Txt>
            <Icon color={palette.text3} name={showCalm ? 'caret-up' : 'caret-down'} size={16} />
          </Pressable>
        ) : null}
        {showCalm ? calm.map((signal) => <SignalRow key={signal.id} signal={signal} />) : null}
      </View>

      {canBuy || canTapSend ? (
        <View style={styles.actions}>
          {/* Every label stays whole: a row that does not fit wraps to a second line, and a label longer than
              the whole row (Latvian "Hide details" in large type) takes a second line inside its button. */}
          {canBuy ? (
            <Button icon="plus" kind="money" onPress={handleBuy} size="small" style={styles.action} wrap>
              {screenCopy.buy}
            </Button>
          ) : null}
          {canTapSend ? (
            <Button kind="secondary" onPress={handleSend} size="small" style={styles.action} wrap>
              {chatsCopy.send}
            </Button>
          ) : null}
          <Button
            icon={details ? 'caret-up' : undefined}
            kind="secondary"
            onPress={() => setDetails((value) => !value)}
            size="small"
            style={styles.action}
            wrap
          >
            {details ? copy.hideDetails : copy.details}
          </Button>
        </View>
      ) : (
        <Button
          icon={details ? 'caret-up' : 'list-checks'}
          kind="secondary"
          onPress={() => setDetails((value) => !value)}
          size="small"
        >
          {details ? copy.hideDetails : copy.details}
        </Button>
      )}

      {/* Checks without a result live here, not on the face of the card. */}
      {details && unchecked.length > 0 ? (
        <View style={styles.signals}>
          {unchecked.map((signal) => (
            <SignalRow key={signal.id} signal={signal} />
          ))}
        </View>
      ) : null}
      {details ? <ChatUiLivingCardDetails card={card} marketCap={header} trades={trades} /> : null}

      <View style={styles.footer}>
        {/* "Risk signals, not a verdict" opens the (i) text of the signals; the footer says only "as of". */}
        <Txt tone="tertiary" variant="footnote">
          {copy.asOf(formatClock(meta.asOf))}
        </Txt>
        {meta.attribution.map((line) => (
          <Pressable accessibilityRole="link" hitSlop={6} key={line.url} onPress={() => void openExternal(line.url)}>
            <Txt style={styles.link} tone="tertiary" variant="footnote">
              {line.text}
            </Txt>
          </Pressable>
        ))}
      </View>

      {/* AI disclosure & 1-tap Report sheet. */}
      {header ? (
        <SaveAssetSheet
          assetKind={TOKENIZED_STOCKS.has(card.mint) ? 'stock' : 'token'}
          existing={existingSaved}
          image={card.imageUrl ?? null}
          mint={card.mint}
          name={card.name || card.symbol}
          onClose={() => setSaveSheetOpen(false)}
          open={saveSheetOpen}
          priceUsd={card.priceUsd}
          symbol={card.symbol || card.name}
        />
      ) : null}
      <Sheet onClose={() => setAiInfoOpen(false)} open={aiInfoOpen}>
        <View style={styles.sheetTitleRow}>
          <LunkoMark size={20} />
          <Txt accessibilityRole="header" style={styles.flex} variant="title3">
            {copy.check.aiInfoTitle}
          </Txt>
        </View>
        <Txt tone="secondary" variant="body">
          {copy.check.aiInfoBody}
        </Txt>
        <View style={styles.sheetButtons}>
          {explanation.source === 'ai' ? (
            <Button
              kind="secondary"
              onPress={() => {
                setAiInfoOpen(false)
                router.push('/settings/feedback')
              }}
              style={styles.flex}
            >
              {copy.check.reportAi}
            </Button>
          ) : null}
          <Button onPress={() => setAiInfoOpen(false)} style={styles.flex}>
            {kitCopy.ok}
          </Button>
        </View>
      </Sheet>

      {/* Guided handoff when tapping Send outside a 1:1 friend chat (e.g. in Mia's chat). */}
      <Sheet onClose={() => setSendHintOpen(false)} open={sendHintOpen} title={copy.check.sendToFriendTitle}>
        <Txt tone="secondary" variant="body">
          {copy.check.sendToFriendBody}
        </Txt>
        <Button
          onPress={() => {
            setSendHintOpen(false)
            router.push('/chats')
          }}
        >
          {copy.check.openChats}
        </Button>
        <Button kind="ghost" onPress={() => setSendHintOpen(false)}>
          {kitCopy.close}
        </Button>
      </Sheet>
    </Card>
  )
}

function TradesPressureBar({
  copy,
  currency,
  lang,
  rate,
  trades,
}: {
  copy: MarketCopy
  currency: ReturnType<typeof useCurrency>
  lang: ReturnType<typeof useUiLanguage>
  rate: ReturnType<typeof useUsdRate>
  trades: PoolTradesData
}) {
  const palette = usePalette()
  const heavy = isHeavySellPressure(trades)
  const infoText =
    trades.volumeBased && trades.buyVolumeUsd !== null && trades.sellVolumeUsd !== null
      ? copy.check.tradesVolumeInfo(
          trades.tradeCount,
          formatCardCompact(trades.buyVolumeUsd, currency, rate, lang),
          formatCardCompact(trades.sellVolumeUsd, currency, rate, lang),
        )
      : copy.check.tradesCountInfo(trades.tradeCount, trades.buys, trades.sells)

  return (
    <Well style={styles.tradesWell}>
      <View style={cardRows.captionRow}>
        <Txt numberOfLines={2} style={cardRows.caption} tone="secondary" variant="caption" weight={700}>
          {copy.check.recentTrades}
        </Txt>
        <InfoButton body={infoText} size={16} title={copy.check.recentTrades} />
      </View>
      {heavy ? (
        <View style={[styles.aiPill, cardRows.captionPill, { backgroundColor: palette.mood.caution.tint }]}>
          <Txt color={palette.mood.caution.text} numberOfLines={1} variant="caption" weight={700}>
            {copy.check.heavySelling}
          </Txt>
        </View>
      ) : null}
      <View style={[styles.tradesTrack, { backgroundColor: palette.surface }]}>
        {trades.buySharePercent > 0 ? (
          <View
            style={[styles.tradesFill, { backgroundColor: palette.market.calm.fill, flex: trades.buySharePercent }]}
          />
        ) : null}
        {trades.sellSharePercent > 0 ? (
          <View
            style={[styles.tradesFill, { backgroundColor: palette.market.rainy.fill, flex: trades.sellSharePercent }]}
          />
        ) : null}
      </View>
      <View style={styles.tradesLabels}>
        <View style={styles.row}>
          <Icon color={palette.market.calm.text} name="trend-up" size={13} />
          <Txt color={palette.market.calm.text} tabular variant="caption" weight={600}>
            {copy.check.buyShare(trades.buySharePercent)}
          </Txt>
        </View>
        <View style={styles.row}>
          <Icon color={palette.market.rainy.text} name="trend-down" size={13} />
          <Txt color={palette.market.rainy.text} tabular variant="caption" weight={600}>
            {copy.check.sellShare(trades.sellSharePercent)}
          </Txt>
        </View>
      </View>
    </Well>
  )
}

function SignalRow({ signal }: { signal: RiskSignal }) {
  const copy = useCopy(MARKET_COPY)
  const palette = usePalette()
  const look = levelTone(palette, signal.level)
  const word = copy.level[signal.level]
  return (
    <View style={styles.signal}>
      {/* Missing data is a caution ("little data") with a question mark; a check without a result is quiet. */}
      <Icon
        accessibilityLabel={signal.missing && signal.level === 'caution' ? `${word}: ${copy.littleData}` : word}
        color={look.text}
        filled={!signal.missing}
        name={signal.missing ? 'question' : LEVEL_ICON[signal.level]}
        size={18}
      />
      <Txt ellipsizeMode="tail" numberOfLines={2} style={styles.flex} tone="secondary" variant="subhead">
        {signal.label}
      </Txt>
      <View style={styles.reading}>
        <Txt numberOfLines={1} tabular variant="subhead" weight={700}>
          {signal.value}
        </Txt>
        <View style={[styles.level, { backgroundColor: look.tint }]}>
          <Txt color={look.text} numberOfLines={1} variant="caption">
            {word}
          </Txt>
        </View>
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  action: { flexGrow: 1 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: space[2] },
  aiPill: {
    borderRadius: radius.pill,
    paddingHorizontal: space[2],
    paddingVertical: 2,
  },
  figure: { flex: 1, gap: 2, justifyContent: 'space-between' },
  figures: { flexDirection: 'row', gap: space[3] },
  flex: { flex: 1 },
  fold: { minHeight: 36 },
  footer: { gap: space[1], paddingTop: space[1] },
  gap: { gap: space[3] },
  infoTap: { alignItems: 'center', height: 22, justifyContent: 'center', width: 22 },
  level: {
    alignItems: 'center',
    borderRadius: radius.pill,
    minWidth: 64,
    paddingHorizontal: space[2],
    paddingVertical: 2,
  },
  link: { textDecorationLine: 'underline' },
  reading: { alignItems: 'flex-end', gap: 2, maxWidth: '45%' },
  row: { alignItems: 'center', flexDirection: 'row', gap: space[1] },
  sheetButtons: { flexDirection: 'row', gap: space[2] },
  sheetTitleRow: { alignItems: 'center', flexDirection: 'row', gap: space[2] },
  saveTap: { alignItems: 'center', height: 24, justifyContent: 'center', width: 32 },
  signal: { alignItems: 'center', flexDirection: 'row', gap: space[2], minHeight: 36 },
  signals: { gap: space[1] },
  state: {
    alignItems: 'center',
    borderRadius: radius.sm,
    flexDirection: 'row',
    gap: space[2],
    paddingHorizontal: space[3],
    paddingVertical: space[2] + 2,
  },
  summaryHead: { alignItems: 'center', flexDirection: 'row', gap: space[1] + 2 },
  summaryWell: { gap: space[1] + 2, paddingHorizontal: space[3], paddingVertical: space[2] + 2 },
  titleText: { flexShrink: 1, gap: 2 },
  titleTools: { alignItems: 'center', alignSelf: 'stretch', gap: 2 },
  tradesFill: { borderRadius: radius.pill, height: 7 },
  tradesLabels: { alignItems: 'center', flexDirection: 'row', justifyContent: 'space-between' },
  tradesTrack: {
    borderRadius: radius.pill,
    flexDirection: 'row',
    gap: 2,
    height: 7,
    overflow: 'hidden',
  },
  tradesWell: { gap: space[1] + 2, paddingHorizontal: space[3], paddingVertical: space[2] },
})
