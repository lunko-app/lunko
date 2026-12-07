import { useMemo, useState } from 'react'
import { PanResponder, StyleSheet, View } from 'react-native'
import Svg, { Circle, Defs, Line, LinearGradient, Path, Stop } from 'react-native-svg'

import { CHART_RANGES, type ChartRange, usePriceChart } from '@/features/market/data-access/market-screen'
import { MARKET_SCREEN_COPY } from '@/features/market/market-screen-copy'
import { MarketUiChange } from '@/features/market/ui/market-ui-parts'
import { changeTone } from '@/features/market/ui/market-ui-tones'
import { formatChange } from '@/features/market/util/format'
import { formatPrice } from '@/features/market/util/format-price'
import { chartTime, nearestPoint, periodChange, priceGeometry, thinPrices } from '@/features/market/util/price-chart'
import { useCopy, useUiLanguage } from '@/i18n/language'
import { radius, space, usePalette } from '@/ui/look'
import { Segmented } from '@/ui/controls'
import { Txt } from '@/ui/text'

// The price of an asset over a day, a week, a month or a year. A finger on the chart shows the price
// at that moment; the line takes the colour of the period's change, always with its figure and arrow.

type ChartAsset = Parameters<typeof usePriceChart>[0]

const HEIGHT = 168
const MAX_POINTS = 180

/** `dayChange` is the change the page shows above the chart: the day view repeats it, never a second number. */
export function MarketUiPriceChart({ asset, dayChange = null }: { asset: ChartAsset; dayChange?: number | null }) {
  const palette = usePalette()
  const lang = useUiLanguage()
  const copy = useCopy(MARKET_SCREEN_COPY)
  const [range, setRange] = useState<ChartRange>('1d')
  const [width, setWidth] = useState(0)
  const [finger, setFinger] = useState<number | null>(null)
  const query = usePriceChart(asset, range)
  const prices = query.data?.data
  const geometry = useMemo(
    () => (prices ? priceGeometry(thinPrices(prices, MAX_POINTS), width, HEIGHT) : null),
    [prices, width],
  )
  const change = range === '1d' && dayChange !== null ? dayChange : prices ? periodChange(prices) : null
  const color = change === null ? palette.text3 : changeTone(palette, change).color
  const touched = finger !== null && geometry ? nearestPoint(geometry.points, finger) : null
  const last = geometry?.points.at(-1)

  // A sideways move takes the chart; an up-or-down move stays with the page's scroll.
  const responder = useMemo(
    () =>
      PanResponder.create({
        onMoveShouldSetPanResponder: (_, gesture) =>
          Math.abs(gesture.dx) > 6 && Math.abs(gesture.dx) > Math.abs(gesture.dy),
        onPanResponderGrant: (event) => setFinger(event.nativeEvent.locationX),
        onPanResponderMove: (event) => setFinger(event.nativeEvent.locationX),
        onPanResponderRelease: () => setFinger(null),
        onPanResponderTerminate: () => setFinger(null),
        onPanResponderTerminationRequest: () => false,
        onStartShouldSetPanResponder: () => false,
      }),
    [],
  )

  return (
    <View style={styles.wrap}>
      <View style={styles.readout}>
        {touched ? (
          <>
            <Txt tabular variant="bodyStrong">
              {formatPrice(touched.price, lang)}
            </Txt>
            <Txt tone="tertiary" variant="subhead">
              {chartTime(touched.at, range, lang)}
            </Txt>
          </>
        ) : (
          <>
            <MarketUiChange value={change} variant="subhead" />
            <Txt tone="tertiary" variant="subhead">
              {copy.rangeLong[range]}
            </Txt>
          </>
        )}
      </View>
      <View
        accessibilityLabel={copy.chartLabel(copy.rangeLong[range], formatChange(change, lang))}
        accessibilityRole="image"
        accessible
        onLayout={(event) => setWidth(Math.round(event.nativeEvent.layout.width))}
        style={styles.chart}
        {...responder.panHandlers}
      >
        {geometry ? (
          <View pointerEvents="none">
            <Svg height={HEIGHT} width={width}>
              <Defs>
                <LinearGradient id="price-area" x1="0" x2="0" y1="0" y2="1">
                  <Stop offset="0" stopColor={color} stopOpacity={0.2} />
                  <Stop offset="1" stopColor={color} stopOpacity={0} />
                </LinearGradient>
              </Defs>
              <Path d={geometry.area} fill="url(#price-area)" />
              <Path
                d={geometry.line}
                fill="none"
                stroke={color}
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth={2.5}
              />
              {touched ? (
                <>
                  <Line
                    stroke={palette.borderStrong}
                    strokeWidth={1}
                    x1={touched.x}
                    x2={touched.x}
                    y1={0}
                    y2={HEIGHT}
                  />
                  <Circle cx={touched.x} cy={touched.y} fill={color} r={6} stroke={palette.surface} strokeWidth={2} />
                </>
              ) : last ? (
                <Circle cx={last.x} cy={last.y} fill={color} r={4} stroke={palette.surface} strokeWidth={2} />
              ) : null}
            </Svg>
          </View>
        ) : query.isPending ? (
          <View style={[styles.empty, { backgroundColor: palette.sunken }]} />
        ) : (
          <View style={[styles.empty, { backgroundColor: palette.sunken }]}>
            <Txt align="center" tone="secondary" variant="footnote">
              {copy.chartEmpty}
            </Txt>
          </View>
        )}
      </View>
      <Segmented
        items={CHART_RANGES.map((id) => ({ id, label: copy.ranges[id] }))}
        onSelect={setRange}
        selected={range}
      />
    </View>
  )
}

const styles = StyleSheet.create({
  chart: { height: HEIGHT },
  empty: {
    alignItems: 'center',
    borderRadius: radius.sm,
    height: HEIGHT,
    justifyContent: 'center',
    opacity: 0.7,
    padding: space[4],
  },
  readout: { alignItems: 'center', flexDirection: 'row', gap: space[2], minHeight: 24 },
  wrap: { gap: space[3] },
})
