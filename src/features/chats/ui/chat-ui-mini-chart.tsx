import { useState } from 'react'
import { type LayoutChangeEvent, Pressable, StyleSheet, View } from 'react-native'
import Svg, { Circle, Defs, LinearGradient, Path, Stop } from 'react-native-svg'

import { type ChartRange, useChartSeries } from '@/features/market/data-access/market-screen'
import type { UsdRate } from '@/features/market/data-access/use-usd-rate'
import { MARKET_SCREEN_COPY } from '@/features/market/market-screen-copy'
import { formatCardPrice } from '@/features/market/util/card-currency'
import { priceGeometry, thinPrices } from '@/features/market/util/price-chart'
import type { FiatCurrency } from '@/i18n/currency'
import { useCopy, useUiLanguage } from '@/i18n/language'
import { radius, space, usePalette } from '@/ui/look'
import { Well } from '@/ui/surface'
import { Txt } from '@/ui/text'

// Compact OHLCV price mini-chart for a Living Card in chat (T-223, C-143).
// Uses Lunko Edge `/market/token/solana/:mint/chart?range=1h|1d|7d` (upgraded in Edge 0.3.7).
// Market direction uses calm green vs rainy blue, never coral (L-02). When a brand-new token has
// fewer than 2 candles, the block omits itself cleanly rather than drawing an empty frame.

const MINI_RANGES: readonly ('1h' | '1d' | '7d')[] = ['1h', '1d', '7d']
const CHART_HEIGHT = 52

export function ChatUiMiniChart({
  currency,
  mint,
  rate,
}: {
  currency: FiatCurrency
  mint: string
  rate: UsdRate | null
}) {
  const [range, setRange] = useState<'1h' | '1d' | '7d'>('1d')
  const [boxWidth, setBoxWidth] = useState(0)
  const series = useChartSeries({ kind: 'token', mint }, range as ChartRange)
  const screenCopy = useCopy(MARKET_SCREEN_COPY)
  const lang = useUiLanguage()
  const palette = usePalette()

  const prices = series.data?.prices ?? []
  if (prices.length < 2) return null

  const thinned = thinPrices(prices, 48)
  const first = thinned[0]?.[1] ?? 0
  const last = thinned.at(-1)?.[1] ?? first
  const up = last >= first
  const stroke = up ? palette.market.calm.text : palette.market.rainy.text
  const fill = up ? palette.market.calm.fill : palette.market.rainy.fill

  const width = boxWidth > 24 ? boxWidth : 280
  const geometry = priceGeometry(thinned, width, CHART_HEIGHT, 4)
  if (!geometry) return null
  const lastPoint = geometry.points.at(-1)
  const gradId = `mini-${mint.slice(0, 8)}-${range}`

  function onLayout(event: LayoutChangeEvent) {
    const measured = Math.round(event.nativeEvent.layout.width)
    if (measured > 0 && measured !== boxWidth) setBoxWidth(measured)
  }

  const lowLabel = formatCardPrice(geometry.low.price, currency, rate, lang)
  const highLabel = formatCardPrice(geometry.high.price, currency, rate, lang)

  return (
    <Well style={styles.well}>
      <View style={styles.top}>
        <Txt numberOfLines={1} style={styles.rangeText} tabular tone="tertiary" variant="caption">
          {`${lowLabel} – ${highLabel}`}
        </Txt>
        <View style={[styles.pills, { backgroundColor: palette.surface, borderColor: palette.border }]}>
          {MINI_RANGES.map((option) => {
            const active = option === range
            return (
              <Pressable
                accessibilityRole="button"
                accessibilityState={{ selected: active }}
                hitSlop={4}
                key={option}
                onPress={() => setRange(option)}
                style={[styles.pill, active ? { backgroundColor: palette.accentTint } : null]}
              >
                <Txt
                  color={active ? palette.text : palette.text2}
                  variant="caption"
                  weight={active ? 700 : 500}
                >
                  {screenCopy.ranges[option]}
                </Txt>
              </Pressable>
            )
          })}
        </View>
      </View>

      <View onLayout={onLayout} style={styles.canvas}>
        {boxWidth > 0 ? (
          <Svg height={CHART_HEIGHT} width={width}>
            <Defs>
              <LinearGradient id={gradId} x1="0" x2="0" y1="0" y2="1">
                <Stop offset="0" stopColor={fill} stopOpacity={0.24} />
                <Stop offset="1" stopColor={fill} stopOpacity={0} />
              </LinearGradient>
            </Defs>
            <Path d={geometry.area} fill={`url(#${gradId})`} />
            <Path d={geometry.line} fill="none" stroke={stroke} strokeLinecap="round" strokeWidth={2.2} />
            {lastPoint ? <Circle cx={lastPoint.x} cy={lastPoint.y} fill={stroke} r={3.5} /> : null}
          </Svg>
        ) : null}
      </View>
    </Well>
  )
}

const styles = StyleSheet.create({
  canvas: { height: CHART_HEIGHT, width: '100%' },
  pill: {
    borderRadius: radius.pill,
    paddingHorizontal: space[2],
    paddingVertical: 2,
  },
  pills: {
    borderRadius: radius.pill,
    borderWidth: 1,
    flexDirection: 'row',
    gap: 2,
    padding: 2,
  },
  rangeText: { flex: 1 },
  top: { alignItems: 'center', flexDirection: 'row', gap: space[2] },
  well: { gap: space[1] + 2, paddingHorizontal: space[3], paddingVertical: space[2] },
})
