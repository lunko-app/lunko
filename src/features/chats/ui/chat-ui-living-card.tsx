import { useState } from 'react'
import { Linking, Pressable, StyleSheet, View } from 'react-native'

import { ChatUiLivingCardDetails } from '@/features/chats/ui/chat-ui-living-card-details'
import { MARKET_COPY } from '@/features/market/market-copy'
import { useTokenCard, type TokenCardData } from '@/features/market/data-access/token-card'
import { changeTone, LEVEL_ICON, levelTone, STATE_ICON, stateTone } from '@/features/market/ui/market-ui-tones'
import { formatChange, formatClock, formatUsd } from '@/features/market/util/format'
import {
  cardFigures,
  cardState,
  cardStateText,
  explainCard,
  riskSignals,
  signalRows,
  type RiskSignal,
} from '@/features/market/util/risk-signals'
import { useCopy, useUiLanguage } from '@/i18n/language'
import { Avatar } from '@/ui/avatar'
import { Button } from '@/ui/button'
import { Icon } from '@/ui/icon'
import { radius, space, usePalette } from '@/ui/look'
import { InfoButton } from '@/ui/sheet'
import { Card } from '@/ui/surface'
import { Txt } from '@/ui/text'

// The Living Card (A-10, A-11): the asset's price and its risk signals, with the source and "as
// of". The message carries only the asset id; every reader fetches fresh data through Lunko Edge.
// Living Colors tell the state, always with an icon and words.

/**
 * In a chat the card sits on one side like a message; on a screen it takes the full width. On an
 * asset page the page itself shows the name and the price, so the card starts with the signals.
 */
const WIDTH = {
  asset: { width: '100%' },
  chat: { alignSelf: 'flex-start', width: '92%' },
  screen: { width: '100%' },
} as const

export function ChatUiLivingCard({ layout = 'chat', mint }: { layout?: keyof typeof WIDTH; mint: string }) {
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
  return <LoadedCard card={query.data} header={layout !== 'asset'} width={width} />
}

function LoadedCard({
  card,
  header,
  width,
}: {
  card: TokenCardData
  header: boolean
  width: (typeof WIDTH)[keyof typeof WIDTH]
}) {
  const copy = useCopy(MARKET_COPY)
  const lang = useUiLanguage()
  const palette = usePalette()
  const [details, setDetails] = useState(false)
  const [showCalm, setShowCalm] = useState(false)
  const signals = riskSignals(card, lang)
  const { allOk, folded: calm, open: attention, unchecked } = signalRows(signals)
  const state = cardState(signals)
  const tone = stateTone(palette, state)
  const [first, second] = explainCard(card, signals, lang)
  const figures = cardFigures(card, lang)
  const change = card.change24hPercent
  const showSymbol = card.symbol && card.symbol.toLowerCase() !== card.name.toLowerCase()
  const letter = Array.from(card.symbol || card.name)[0]?.toUpperCase() ?? '?'

  return (
    <Card style={[width, styles.gap]}>
      {header ? (
        <View style={styles.header}>
          <Avatar label={letter} seed={card.mint} size={44} />
          <View style={styles.title}>
            <View style={styles.row}>
              <Txt numberOfLines={1} style={styles.shrink} variant="title3">
                {card.name || copy.unnamedToken}
              </Txt>
              {/* The address and the network live under (i), never on the card itself (B-09). */}
              <InfoButton
                rows={[
                  { label: copy.network, value: 'Solana' },
                  { label: copy.tokenAddress, value: card.mint },
                ]}
                size={18}
                title={copy.aboutToken}
              />
            </View>
            <Txt numberOfLines={1} tone="secondary" variant="footnote">
              {showSymbol ? `${card.symbol} · Solana` : 'Solana'}
            </Txt>
          </View>
          <View style={styles.price}>
            <Txt tabular variant="title3">
              {formatUsd(card.priceUsd, lang)}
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

      <View style={[styles.state, { backgroundColor: tone.tint }]}>
        <Icon color={tone.text} filled name={STATE_ICON[state]} size={20} />
        <Txt color={tone.text} style={styles.flex} variant="callout">
          {cardStateText(state, lang)}
        </Txt>
        {/* Terms such as GT Score or honeypot get their plain meaning one tap away (B-09). */}
        <InfoButton
          body={copy.signalsBody}
          rows={signals.map((signal) => ({ label: signal.label, value: signal.note }))}
          title={copy.signalsTitle}
        />
      </View>

      {/* Three figures, not a sentence (owner, 10.12: less text); a screen reader still reads the two sentences. */}
      {figures.length > 0 ? (
        <View accessibilityLabel={`${first} ${second}`} accessible style={styles.figures}>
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
      ) : (
        <Txt tone="secondary" variant="body">
          {first} {second}
        </Txt>
      )}

      {/* Signals that need a look stay open; the ones that are OK fold into one line (P-17). */}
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

      <Button
        icon={details ? 'caret-up' : 'list-checks'}
        kind="secondary"
        onPress={() => setDetails((value) => !value)}
        size="small"
      >
        {details ? copy.hideDetails : copy.details}
      </Button>
      {/* Checks without a result live here, not on the face of the card (owner, 10.12: less text). */}
      {details && unchecked.length > 0 ? (
        <View style={styles.signals}>
          {unchecked.map((signal) => (
            <SignalRow key={signal.id} signal={signal} />
          ))}
        </View>
      ) : null}
      {details ? <ChatUiLivingCardDetails card={card} marketCap={header} /> : null}

      <View style={styles.footer}>
        {/* "Risk signals, not a verdict" opens the (i) text of the signals; the footer says only "as of". */}
        <Txt tone="tertiary" variant="footnote">
          {copy.asOf(formatClock(card.asOf))}
        </Txt>
        {card.attribution.map((line) => (
          <Pressable accessibilityRole="link" hitSlop={6} key={line.url} onPress={() => void Linking.openURL(line.url)}>
            <Txt style={styles.link} tone="tertiary" variant="footnote">
              {line.text}
            </Txt>
          </Pressable>
        ))}
      </View>
    </Card>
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
      {/* The label keeps the row's width: the value and the level stack on the right, so a word never
          breaks in the middle on a narrow card; a label too long for two lines ends with "…". */}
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
  // Equal columns, the figure at the foot: a label on two lines never lifts its figure off the line of the others.
  figure: { flex: 1, gap: 2, justifyContent: 'space-between' },
  figures: { flexDirection: 'row', gap: space[3] },
  flex: { flex: 1 },
  fold: { minHeight: 36 },
  footer: { gap: space[1], paddingTop: space[1] },
  gap: { gap: space[3] },
  header: { alignItems: 'center', flexDirection: 'row', gap: space[3] },
  link: { textDecorationLine: 'underline' },
  level: {
    alignItems: 'center',
    borderRadius: radius.pill,
    minWidth: 64,
    paddingHorizontal: space[2],
    paddingVertical: 2,
  },
  price: { alignItems: 'flex-end', gap: 2 },
  reading: { alignItems: 'flex-end', gap: 2, maxWidth: '45%' },
  row: { alignItems: 'center', flexDirection: 'row', gap: space[1] },
  shrink: { flexShrink: 1 },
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
  title: { flex: 1, gap: 2 },
})
