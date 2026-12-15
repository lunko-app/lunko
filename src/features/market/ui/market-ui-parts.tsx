import { useState } from 'react'
import { Image, Pressable, type PressableStateCallbackType, StyleSheet, View } from 'react-native'

import { openExternal } from '@/core/open-external'
import type { MarketItem } from '@/features/market/data-access/market-screen'
import type { Attribution } from '@/features/market/data-access/market-edge'
import { MARKET_SCREEN_COPY } from '@/features/market/market-screen-copy'
import { useMarketSelected, useRowQuote } from '@/features/market/ui/market-selection'
import { changeTone } from '@/features/market/ui/market-ui-tones'
import { formatChange, formatClock } from '@/features/market/util/format'
import { logoThroughEdge } from '@/features/market/util/logo-url'
import { formatPrice } from '@/features/market/util/format-price'
import { useCopy, useUiLanguage } from '@/i18n/language'
import { Avatar } from '@/ui/avatar'
import { Icon } from '@/ui/icon'
import { radius, space, usePalette } from '@/ui/look'
import { Txt } from '@/ui/text'

// Pieces of the Market screen: an asset's logo, a list row, a price change and the data footer.

/** The provider's logo of an asset, or its first letter when there is none or it fails to load. */
export function MarketUiLogo({
  image,
  seed,
  size = 40,
  symbol,
}: {
  image: string | null
  seed: string
  size?: number
  symbol: string
}) {
  const palette = usePalette()
  const [failed, setFailed] = useState(false)
  const letter = Array.from(symbol)[0]?.toUpperCase() ?? '?'
  // Through Lunko Edge: the image host never sees the phone.
  const shown = logoThroughEdge(image)
  if (!shown || failed) return <Avatar label={letter} seed={seed} size={size} />
  return (
    <Image
      accessibilityIgnoresInvertColors
      onError={() => setFailed(true)}
      // Token logos arrive at 250 px or more and are drawn at 40: decoded at the size they are drawn.
      resizeMethod="resize"
      source={{ uri: shown }}
      style={{ backgroundColor: palette.sunken, borderRadius: size / 2, height: size, width: size }}
    />
  )
}

/** A price change with its arrow: up is calm green, down is rainy blue, never coral. */
/** `compact` drops the arrow for narrow cells: the sign still says up or down, never the colour alone. */
export function MarketUiChange({
  compact = false,
  value,
  variant = 'footnote',
}: {
  compact?: boolean
  value: number | null
  variant?: 'footnote' | 'callout' | 'subhead'
}) {
  const palette = usePalette()
  const lang = useUiLanguage()
  const fit = compact ? ({ adjustsFontSizeToFit: true, minimumFontScale: 0.75, numberOfLines: 1 } as const) : null
  if (value === null) {
    return (
      <Txt tone="tertiary" variant={variant} {...fit}>
        {formatChange(null, lang)}
      </Txt>
    )
  }
  // A change that rounds to zero is flat: no arrow, no colour.
  if (Math.abs(value) < 0.05) {
    return (
      <Txt tabular tone="secondary" variant={variant} weight={600} {...fit}>
        {formatChange(0, lang)}
      </Txt>
    )
  }
  const tone = changeTone(palette, value)
  if (compact) {
    return (
      <Txt color={tone.color} tabular variant={variant} weight={600} {...fit}>
        {formatChange(value, lang)}
      </Txt>
    )
  }
  return (
    <View style={styles.change}>
      <Icon color={tone.color} name={tone.icon} size={variant === 'callout' ? 16 : 14} />
      <Txt color={tone.color} tabular variant={variant} weight={600}>
        {formatChange(value, lang)}
      </Txt>
    </View>
  )
}

/** One asset in a list: logo, name and ticker on the left, price and 24 h change on the right. */
export function MarketUiRow({ item, onPress }: { item: MarketItem; onPress: () => void }) {
  const lang = useUiLanguage()
  const palette = usePalette()
  const ticker = item.stock?.ticker ?? item.symbol
  const selected = useMarketSelected(item)
  const quote = useRowQuote(item)
  // A row is chosen only on a computer, beside the asset it shows, and there it is a pressed button
  // (React Native's types leave `aria-pressed` out; react-native-web passes it on). A phone's row
  // never is, so it gets no state at all, as in 1.1.1.
  const chosen: object = selected ? { 'aria-pressed': true } : {}
  return (
    <Pressable
      {...chosen}
      accessibilityLabel={`${item.name}, ${ticker}, ${formatPrice(quote.price, lang)}`}
      accessibilityRole="button"
      onPress={onPress}
      style={(state) => {
        // `hovered` comes with a pointer (a computer); a phone has none.
        const { hovered, pressed } = state as PressableStateCallbackType & { hovered?: boolean }
        return [
          styles.row,
          selected
            ? { backgroundColor: palette.accentTint }
            : pressed || hovered
              ? { backgroundColor: palette.sunken }
              : null,
        ]
      }}
    >
      <MarketUiLogo image={item.image} seed={item.id} symbol={ticker} />
      <View style={styles.name}>
        <Txt numberOfLines={1} variant="bodyStrong">
          {item.name}
        </Txt>
        <Txt numberOfLines={1} tone="secondary" variant="footnote">
          {item.rank !== null && item.kind === 'coin' ? `#${item.rank} · ${ticker}` : ticker}
        </Txt>
      </View>
      <View style={styles.price}>
        <Txt numberOfLines={1} tabular variant="bodyStrong">
          {formatPrice(quote.price, lang)}
        </Txt>
        <MarketUiChange value={quote.change24h} />
      </View>
    </Pressable>
  )
}

/** "As of 14:02" and the source lines with their links, next to the data. */
export function MarketUiSource({
  asOf,
  attribution,
  stale,
}: {
  asOf: string
  attribution: Attribution[]
  stale?: boolean
}) {
  const copy = useCopy(MARKET_SCREEN_COPY)
  return (
    <View style={styles.source}>
      <Txt tone="tertiary" variant="footnote">
        {stale ? `${copy.asOf(formatClock(asOf))} · ${copy.stale}` : copy.asOf(formatClock(asOf))}
      </Txt>
      {attribution.map((line) => (
        <Pressable accessibilityRole="link" hitSlop={6} key={line.url} onPress={() => void openExternal(line.url)}>
          <Txt style={styles.link} tone="tertiary" variant="footnote">
            {line.text}
          </Txt>
        </Pressable>
      ))}
    </View>
  )
}

/** Rows that stand in while a list loads, so the screen does not jump. */
export function MarketUiSkeleton({ rows = 6 }: { rows?: number }) {
  const palette = usePalette()
  return (
    <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      {Array.from({ length: rows }, (_, index) => (
        <View key={index} style={styles.row}>
          <View style={[styles.ghostCircle, { backgroundColor: palette.sunken }]} />
          <View style={styles.name}>
            <View style={[styles.ghostLine, { backgroundColor: palette.sunken, width: '55%' }]} />
            <View style={[styles.ghostLine, { backgroundColor: palette.sunken, width: '30%' }]} />
          </View>
          <View style={[styles.ghostLine, { backgroundColor: palette.sunken, width: 64 }]} />
        </View>
      ))}
    </View>
  )
}

const styles = StyleSheet.create({
  change: { alignItems: 'center', flexDirection: 'row', gap: 2 },
  ghostCircle: { borderRadius: 20, height: 40, width: 40 },
  ghostLine: { borderRadius: radius.sm, height: 12 },
  link: { textDecorationLine: 'underline' },
  name: { flex: 1, gap: 2 },
  price: { alignItems: 'flex-end', gap: 2, maxWidth: '45%' },
  row: {
    alignItems: 'center',
    borderRadius: radius.sm,
    flexDirection: 'row',
    gap: space[3],
    minHeight: 64,
    paddingHorizontal: space[2],
    paddingVertical: space[2],
  },
  source: { gap: space[1] },
})
