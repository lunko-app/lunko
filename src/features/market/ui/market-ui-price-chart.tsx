import { type ReactNode, useEffect, useMemo, useState } from 'react'
import { PanResponder, Pressable, type StyleProp, StyleSheet, View, type ViewStyle } from 'react-native'
import Animated, {
  cancelAnimation,
  Easing,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withRepeat,
  withSequence,
  withTiming,
} from 'react-native-reanimated'
import Svg, { Circle, Defs, G, Line, LinearGradient, Path, Rect, Stop } from 'react-native-svg'

import {
  type ChartAsset,
  type ChartMetric,
  type ChartRange,
  candlesAvailable,
  chartRanges,
  useChartCandles,
  useChartSeries,
  useFullCharts,
} from '@/features/market/data-access/market-screen'
import { MARKET_SCREEN_COPY } from '@/features/market/market-screen-copy'
import { MarketUiChange } from '@/features/market/ui/market-ui-parts'
import { changeTone } from '@/features/market/ui/market-ui-tones'
import { formatChange } from '@/features/market/util/format'
import { formatCompact, formatPrice } from '@/features/market/util/format-price'
import {
  type BarGeometry,
  barGeometry,
  candleGeometry,
  type ChartPoint,
  fingerTime,
  nearestPoint,
  periodChange,
  priceGeometry,
  smoothPath,
  thinCandles,
  thinPrices,
  thinVolumes,
  totalVolume,
} from '@/features/market/util/price-chart'
import { useCopy, useUiLanguage } from '@/i18n/language'
import { Button } from '@/ui/button'
import { tapHaptic } from '@/ui/haptics'
import { Icon } from '@/ui/icon'
import { alpha, motion, radius, space, usePalette } from '@/ui/look'
import { Card } from '@/ui/surface'
import { Txt } from '@/ui/text'

// The chart of an asset page (T-219, P-15 (9)). The big figure above the card is the chart's
// readout: the range, the metric and a finger change it, and nothing inside the card repeats it.
// Price, market cap (coins) or volume; a line or candles for price, with the volume as bars under
// it; the highest and lowest point marked with their figures; a change always with its arrow. No
// order book, leverage or indicators (P-05).

/** The drawing area: the same height in every state, so nothing below it jumps. */
const AREA = 232
const STRIP = 40
const STRIP_GAP = 8
/** Room above and below a line for the figures of its highest and lowest point. */
const LABEL_ROOM = 22
const LABEL_WIDTH = 120
const MAX_POINTS = 180
const MAX_CANDLES = 48
const MAX_BARS = 60
const ROOM = { bottom: LABEL_ROOM, top: LABEL_ROOM }

const EASE = Easing.bezier(...motion.easing.standard)

type Target = { x: number; y: number; at: number; value: number }

export function MarketUiPriceChart({
  asset,
  dayChange,
  price,
  fiat,
}: {
  asset: ChartAsset
  /** The day's change the page has: the day view repeats it rather than working out a second one. */
  dayChange: number | null
  /** The price now, from the page: the readout at rest. */
  price: number | null
  /** The price in the person's currency, as words, when there is one worth showing (C-139). */
  fiat: string | null
}) {
  const copy = useCopy(MARKET_SCREEN_COPY)
  const lang = useUiLanguage()
  const palette = usePalette()
  const reduced = useReducedMotion()
  const [picked, setRange] = useState<ChartRange>('1d')
  const [metric, setMetric] = useState<ChartMetric>('price')
  const [candleView, setCandleView] = useState(false)
  const [width, setWidth] = useState(0)
  const [finger, setFinger] = useState<number | null>(null)

  const full = useFullCharts()
  const ranges = chartRanges(asset, full)
  // An older Edge offers fewer ranges: one it lacks shows its nearest neighbour instead of nothing.
  const range: ChartRange = ranges.includes(picked) ? picked : picked === 'max' ? '1y' : '1d'
  // Without coin candles there is no switch at all, rather than one that never turns.
  const viewSwitch = full || asset.kind === 'token'
  const metrics: ChartMetric[] = asset.kind === 'coin' ? ['price', 'cap', 'volume'] : ['price', 'volume']
  // A coin's volume exists a day at a time: an hour or a single day has no bars.
  const dayBarsOnly = asset.kind === 'coin' && metric === 'volume'
  const series = useChartSeries(asset, range)
  const canCandles = candlesAvailable(asset, range, full)
  const showCandles = metric === 'price' && candleView && canCandles
  const coinCandles = useChartCandles(asset, range, showCandles)
  const data = series.data
  const candles = showCandles ? (asset.kind === 'token' ? (data?.candles ?? null) : (coinCandles.data ?? null)) : null
  const volumes = useMemo(() => data?.volumes ?? [], [data])
  const linePoints = useMemo(() => (metric === 'cap' ? (data?.caps ?? []) : (data?.prices ?? [])), [data, metric])
  const strip = metric === 'price' && volumes.length > 0
  const plotHeight = strip ? AREA - STRIP - STRIP_GAP : AREA

  const geometry = useMemo(() => {
    if (width <= 0 || !data) return null
    if (metric === 'volume') {
      const bars = barGeometry(thinVolumes(volumes, MAX_BARS), width, AREA, LABEL_ROOM)
      return bars ? { bars, kind: 'bars' as const } : null
    }
    if (showCandles) {
      const shapes = candles ? candleGeometry(thinCandles(candles, MAX_CANDLES), width, plotHeight, ROOM) : null
      return shapes ? { kind: 'candles' as const, shapes } : null
    }
    const line = priceGeometry(thinPrices(linePoints, MAX_POINTS), width, plotHeight, 3, ROOM)
    return line ? { kind: 'line' as const, line } : null
  }, [candles, data, linePoints, metric, plotHeight, showCandles, volumes, width])
  const stripBars = useMemo(
    () => (strip && width > 0 ? barGeometry(thinVolumes(volumes, MAX_BARS), width, STRIP) : null),
    [strip, volumes, width],
  )

  const targets: Target[] = !geometry
    ? []
    : geometry.kind === 'line'
      ? geometry.line.points.map((point) => ({ at: point.at, value: point.price, x: point.x, y: point.y }))
      : geometry.kind === 'candles'
        ? geometry.shapes.candles.map((shape) => ({
            at: shape.at,
            value: shape.candle.close,
            x: shape.x,
            y: shape.bodyTop,
          }))
        : geometry.bars.bars.map((bar) => ({ at: bar.at, value: bar.value, x: bar.x, y: bar.top }))
  const touched = finger !== null ? nearestPoint(targets, finger) : null

  const prices = data?.prices ?? []
  const change =
    metric === 'volume'
      ? null
      : metric === 'price' && range === '1d' && dayChange !== null
        ? dayChange
        : periodChange(metric === 'cap' ? (data?.caps ?? []) : prices)
  const color = change === null || Math.abs(change) < 0.05 ? palette.text2 : changeTone(palette, change).color

  // A sideways move takes the chart; an up-or-down move stays with the page's scroll.
  const responder = useMemo(
    () =>
      PanResponder.create({
        onMoveShouldSetPanResponder: (_, gesture) =>
          Math.abs(gesture.dx) > 6 && Math.abs(gesture.dx) > Math.abs(gesture.dy),
        onPanResponderGrant: (event) => {
          tapHaptic()
          setFinger(event.nativeEvent.locationX)
        },
        onPanResponderMove: (event) => setFinger(event.nativeEvent.locationX),
        onPanResponderRelease: () => setFinger(null),
        onPanResponderTerminate: () => setFinger(null),
        onPanResponderTerminationRequest: () => false,
        onStartShouldSetPanResponder: () => false,
      }),
    [],
  )

  // A new range, metric or view fades in, with a short rise; with reduced motion only a short fade.
  const loading = series.isPending || (showCandles && asset.kind === 'coin' && coinCandles.isPending)
  const failed = !loading && (series.isError || (showCandles && asset.kind === 'coin' && coinCandles.isError))
  const fade = useSharedValue(1)
  const drawn = `${range}|${metric}|${showCandles}|${loading}|${geometry ? 'drawn' : 'none'}`
  useEffect(() => {
    fade.set(0)
    fade.set(withTiming(1, { duration: reduced ? motion.duration.fast : motion.duration.base, easing: EASE }))
  }, [drawn, fade, reduced])
  const fadeStyle = useAnimatedStyle(() => ({
    opacity: fade.value,
    transform: [{ translateY: reduced ? 0 : (1 - fade.value) * space[1] }],
  }))

  function chooseMetric(next: ChartMetric) {
    if (next === metric) return
    tapHaptic()
    setFinger(null)
    setMetric(next)
    if (next === 'volume' && asset.kind === 'coin' && (range === '1h' || range === '1d')) setRange('7d')
  }

  function chooseRange(next: ChartRange) {
    if (next === range) return
    tapHaptic()
    setFinger(null)
    setRange(next)
  }

  function chooseView(candleNext: boolean) {
    if (candleNext === candleView) return
    tapHaptic()
    setFinger(null)
    setCandleView(candleNext)
  }

  const valueText = (value: number | null) =>
    metric === 'price' ? formatPrice(value, lang) : formatCompact(value, lang)
  const readout: { figure: string | null; line: ReactNode } = touched
    ? {
        figure: valueText(touched.value),
        // A coin's volume bar is a whole day: its time of day would mean nothing.
        line: <Quiet>{fingerTime(touched.at, range, lang, dayBarsOnly)}</Quiet>,
      }
    : metric === 'price'
      ? {
          figure:
            price !== null ? formatPrice(price, lang) : prices.length ? valueText(prices.at(-1)?.[1] ?? null) : null,
          line: loading ? null : <ChangeLine change={change} period={copy.rangeLong[range]} fiat={fiat} />,
        }
      : metric === 'cap'
        ? {
            figure: data ? valueText(data.caps.at(-1)?.[1] ?? null) : null,
            line: data ? <ChangeLine change={change} period={copy.rangeLong[range]} fiat={null} /> : null,
          }
        : {
            figure: data ? valueText(totalVolume(volumes)) : null,
            line: data ? <Quiet>{copy.volumeTotal(copy.rangeLong[range])}</Quiet> : null,
          }

  return (
    <>
      <Readout figure={readout.figure} line={readout.line} />
      <Card style={styles.card}>
        <View style={styles.controls}>
          <Pills
            fit
            items={metrics.map((id) => ({ id, label: copy.metrics[id] }))}
            onSelect={chooseMetric}
            selected={metric}
          />
          {metric === 'price' && viewSwitch ? (
            <ViewSwitch
              candles={showCandles}
              candlesLabel={copy.chartCandles}
              disabled={!canCandles}
              lineLabel={copy.chartLine}
              onSelect={chooseView}
            />
          ) : null}
        </View>
        <View
          onLayout={(event) => setWidth(Math.round(event.nativeEvent.layout.width))}
          style={styles.area}
          {...responder.panHandlers}
        >
          <Animated.View
            accessibilityLabel={copy.chartLabel(copy.rangeLong[range], formatChange(change, lang))}
            accessibilityRole="image"
            accessible
            pointerEvents="none"
            style={[styles.fill, fadeStyle]}
          >
            {loading ? (
              <Ghost reduced={reduced} width={width} />
            ) : failed ? null : !geometry ? (
              <Empty text={copy.chartEmpty} width={width} />
            ) : (
              <>
                <Svg height={AREA} width={width}>
                  {geometry.kind === 'line' ? (
                    <LinePlot color={color} points={geometry.line} touched={touched} />
                  ) : geometry.kind === 'candles' ? (
                    <CandlePlot shapes={geometry.shapes} touched={touched} />
                  ) : (
                    <BarPlot bars={geometry.bars} height={AREA} touched={touched} />
                  )}
                  {stripBars ? (
                    <BarPlot bars={stripBars} height={STRIP} offset={AREA - STRIP} quiet touched={touched} />
                  ) : null}
                </Svg>
                {touched ? null : geometry.kind === 'line' ? (
                  <Extremes high={geometry.line.high} low={geometry.line.low} text={valueText} width={width} />
                ) : geometry.kind === 'candles' ? (
                  <Extremes high={geometry.shapes.high} low={geometry.shapes.low} text={valueText} width={width} />
                ) : (
                  <Label
                    text={valueText(geometry.bars.peak.value)}
                    width={width}
                    x={geometry.bars.peak.x}
                    y={geometry.bars.peak.top - LABEL_ROOM + 2}
                  />
                )}
              </>
            )}
          </Animated.View>
          {failed ? (
            <View style={StyleSheet.absoluteFill}>
              <Problem
                onRetry={() => {
                  // Both can fail at once: one tap brings back each of them.
                  if (series.isError) void series.refetch()
                  if (coinCandles.isError) void coinCandles.refetch()
                }}
                retry={copy.tryAgain}
                text={copy.chartFailed}
              />
            </View>
          ) : null}
        </View>
        <Pills
          disabled={(id) => dayBarsOnly && (id === '1h' || id === '1d')}
          items={ranges.map((id) => ({ id, label: copy.ranges[id] }))}
          onSelect={chooseRange}
          selected={range}
        />
      </Card>
    </>
  )
}

/** The big figure and one small line under it; a skeleton holds the place while there is none. */
function Readout({ figure, line }: { figure: string | null; line: ReactNode }) {
  const palette = usePalette()
  return (
    <View style={styles.readout}>
      {figure ? (
        <Txt adjustsFontSizeToFit minimumFontScale={0.7} numberOfLines={1} tabular variant="display">
          {figure}
        </Txt>
      ) : (
        <View style={[styles.ghostText, { backgroundColor: palette.sunken, height: 40, width: '55%' }]} />
      )}
      <View style={styles.readoutLine}>
        {line ?? <View style={[styles.ghostText, { backgroundColor: palette.sunken, height: 18, width: '35%' }]} />}
      </View>
    </View>
  )
}

function Quiet({ children }: { children: string }) {
  return (
    <Txt numberOfLines={1} tone="secondary" variant="callout">
      {children}
    </Txt>
  )
}

/** "↗ +6,6 % за день · ≈ 2 753 €" or "· ≈ €63.10": the arrow comes with the colour, never the colour alone. */
function ChangeLine({ change, period, fiat }: { change: number | null; period: string; fiat: string | null }) {
  // Without a change there is nothing to say for the period: the chart itself says why.
  if (change === null) {
    return fiat ? (
      <Txt numberOfLines={1} tabular tone="tertiary" variant="callout">
        {fiat}
      </Txt>
    ) : null
  }
  return (
    <>
      <MarketUiChange value={change} variant="callout" />
      <Txt numberOfLines={1} tone="secondary" variant="callout">
        {period}
      </Txt>
      {fiat ? (
        <Txt numberOfLines={1} tabular tone="tertiary" variant="callout">
          {`· ${fiat}`}
        </Txt>
      ) : null}
    </>
  )
}

function Pills<T extends string>({
  disabled,
  fit = false,
  items,
  onSelect,
  selected,
}: {
  disabled?: (id: T) => boolean
  /** Each pill as wide as its word, instead of equal shares of the row. */
  fit?: boolean
  items: { id: T; label: string }[]
  onSelect: (id: T) => void
  selected: T
}) {
  const palette = usePalette()
  const row: StyleProp<ViewStyle> = [styles.pills, { backgroundColor: palette.sunken }, fit ? styles.shrink : null]
  return (
    <View accessibilityRole="tablist" style={row}>
      {items.map((item) => {
        const active = item.id === selected
        const off = disabled?.(item.id) ?? false
        return (
          <Pressable
            accessibilityRole="tab"
            accessibilityState={{ disabled: off, selected: active }}
            disabled={off}
            hitSlop={4}
            key={item.id}
            onPress={() => onSelect(item.id)}
            style={[
              styles.pill,
              fit ? styles.pillFit : styles.grow,
              active ? { backgroundColor: palette.dark ? palette.raised : palette.surface } : null,
              off ? styles.off : null,
            ]}
          >
            <Txt
              numberOfLines={1}
              tone={active ? 'primary' : 'secondary'}
              variant="footnote"
              weight={active ? 700 : 600}
            >
              {/* A pill is one line: Android may break "1 рік" at the space and show only "1". */}
              {item.label.replace(/ /g, ' ')}
            </Txt>
          </Pressable>
        )
      })}
    </View>
  )
}

/** Line or candles: two small drawn marks, since the icon set has no candle. */
function ViewSwitch({
  candles,
  candlesLabel,
  disabled,
  lineLabel,
  onSelect,
}: {
  candles: boolean
  candlesLabel: string
  disabled: boolean
  lineLabel: string
  onSelect: (candles: boolean) => void
}) {
  const palette = usePalette()
  const mark = (active: boolean) => (active ? palette.text : palette.text2)
  const button = (forCandles: boolean, label: string, glyph: ReactNode) => {
    const active = candles === forCandles
    const off = forCandles && disabled
    return (
      <Pressable
        accessibilityLabel={label}
        accessibilityRole="tab"
        accessibilityState={{ disabled: off, selected: active }}
        disabled={off}
        hitSlop={4}
        onPress={() => onSelect(forCandles)}
        style={[
          styles.glyph,
          active ? { backgroundColor: palette.dark ? palette.raised : palette.surface } : null,
          off ? styles.off : null,
        ]}
      >
        {glyph}
      </Pressable>
    )
  }
  return (
    <View accessibilityRole="tablist" style={[styles.pills, { backgroundColor: palette.sunken }]}>
      {button(
        false,
        lineLabel,
        <Svg height={18} viewBox="0 0 18 18" width={18}>
          <Path
            d="M2 13.5 L6.5 8.5 L10 11 L16 4.5"
            fill="none"
            stroke={mark(!candles)}
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeWidth={1.9}
          />
        </Svg>,
      )}
      {button(
        true,
        candlesLabel,
        <Svg height={18} viewBox="0 0 18 18" width={18}>
          <Line stroke={mark(candles)} strokeLinecap="round" strokeWidth={1.6} x1={5.5} x2={5.5} y1={2.5} y2={15.5} />
          <Rect fill="none" height={7} rx={1} stroke={mark(candles)} strokeWidth={1.6} width={4} x={3.5} y={5.5} />
          <Line stroke={mark(candles)} strokeLinecap="round" strokeWidth={1.6} x1={12.5} x2={12.5} y1={3} y2={15} />
          <Rect fill={mark(candles)} height={6} rx={1} width={5} x={10} y={6.5} />
        </Svg>,
      )}
    </View>
  )
}

function LinePlot({
  color,
  points,
  touched,
}: {
  color: string
  points: { area: string; line: string; points: ChartPoint[] }
  touched: Target | null
}) {
  const palette = usePalette()
  const last = points.points.at(-1)
  return (
    <>
      <Defs>
        <LinearGradient id="chart-area" x1="0" x2="0" y1="0" y2="1">
          <Stop offset="0" stopColor={color} stopOpacity={0.26} />
          <Stop offset="1" stopColor={color} stopOpacity={0} />
        </LinearGradient>
      </Defs>
      <Path d={points.area} fill="url(#chart-area)" />
      <Path d={points.line} fill="none" stroke={color} strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} />
      {touched ? (
        <>
          <Line
            stroke={palette.borderStrong}
            strokeDasharray="3 4"
            strokeWidth={1}
            x1={touched.x}
            x2={touched.x}
            y1={0}
            y2={AREA}
          />
          <Circle cx={touched.x} cy={touched.y} fill={color} r={6} stroke={palette.surface} strokeWidth={2} />
        </>
      ) : last ? (
        <Circle cx={last.x} cy={last.y} fill={color} r={4} stroke={palette.surface} strokeWidth={2} />
      ) : null}
    </>
  )
}

function CandlePlot({
  shapes,
  touched,
}: {
  shapes: NonNullable<ReturnType<typeof candleGeometry>>
  touched: Target | null
}) {
  const palette = usePalette()
  const up = palette.market.calm.text
  const down = palette.market.rainy.text
  return (
    <>
      {touched ? (
        <Line
          stroke={palette.borderStrong}
          strokeDasharray="3 4"
          strokeWidth={1}
          x1={touched.x}
          x2={touched.x}
          y1={0}
          y2={AREA}
        />
      ) : null}
      {shapes.candles.map((shape) => {
        const tone = shape.up ? up : down
        const dim = touched !== null && touched.at !== shape.at ? 0.45 : 1
        return (
          <G key={shape.at}>
            <Line
              opacity={dim}
              stroke={tone}
              strokeWidth={1.2}
              x1={shape.x}
              x2={shape.x}
              y1={shape.wickTop}
              y2={shape.wickBottom}
            />
            <Rect
              fill={shape.up ? palette.surface : tone}
              height={Math.max(1, shape.bodyBottom - shape.bodyTop)}
              opacity={dim}
              rx={Math.min(1.5, shape.width / 4)}
              stroke={tone}
              strokeWidth={1.2}
              width={shape.width}
              x={shape.x - shape.width / 2}
              y={shape.bodyTop}
            />
          </G>
        )
      })}
    </>
  )
}

function BarPlot({
  bars,
  height,
  offset = 0,
  quiet = false,
  touched,
}: {
  bars: BarGeometry
  height: number
  offset?: number
  quiet?: boolean
  touched: Target | null
}) {
  const palette = usePalette()
  const fill = palette.accents.quiet.fill
  // The bar under a finger lights up; in the strip under the price, the bar nearest the finger.
  const lit = touched ? nearestPoint(bars.bars, touched.x) : null
  // In the quiet strip a hairline of dust trades reads as noise: only a bar with some height stays.
  const shown = quiet ? bars.bars.filter((bar) => bar === lit || height - bar.top > 1) : bars.bars
  return (
    <>
      {shown.map((bar) => (
        <Rect
          fill={bar === lit ? palette.text : fill}
          height={height - bar.top}
          key={bar.at}
          opacity={bar === lit ? 1 : quiet ? 0.4 : 0.55}
          rx={Math.min(2, bar.width / 3)}
          width={bar.width}
          x={bar.x - bar.width / 2}
          y={offset + bar.top}
        />
      ))}
    </>
  )
}

/** The figures of the highest and the lowest point, kept inside the card. */
function Extremes({
  high,
  low,
  text,
  width,
}: {
  high: { x: number; y: number; price: number }
  low: { x: number; y: number; price: number }
  text: (value: number) => string
  width: number
}) {
  if (high.price === low.price) return null
  return (
    <>
      <Label text={text(high.price)} width={width} x={high.x} y={high.y - LABEL_ROOM + 2} />
      <Label text={text(low.price)} width={width} x={low.x} y={low.y + 4} />
    </>
  )
}

function Label({ text, width, x, y }: { text: string; width: number; x: number; y: number }) {
  const left = Math.min(Math.max(x - LABEL_WIDTH / 2, 0), Math.max(0, width - LABEL_WIDTH))
  const align = x - LABEL_WIDTH / 2 < 0 ? 'left' : x + LABEL_WIDTH / 2 > width ? 'right' : 'center'
  return (
    <View style={[styles.label, { left, top: Math.max(0, y) }]}>
      <Txt align={align} numberOfLines={1} tabular tone="secondary" variant="caption" weight={600}>
        {text}
      </Txt>
    </View>
  )
}

/** While the chart loads: a faint line that breathes, already the shape of a chart. */
function Ghost({ reduced, width }: { reduced: boolean; width: number }) {
  const palette = usePalette()
  const glow = useSharedValue(0.6)
  useEffect(() => {
    if (reduced) return
    glow.set(
      withRepeat(
        withSequence(
          withTiming(0.3, { duration: motion.duration.slow * 2, easing: EASE }),
          withTiming(0.75, { duration: motion.duration.slow * 2, easing: EASE }),
        ),
        -1,
      ),
    )
    return () => cancelAnimation(glow)
  }, [glow, reduced])
  const style = useAnimatedStyle(() => ({ opacity: glow.value }))
  const path = useMemo(() => {
    if (width <= 0) return ''
    const steps = 12
    return smoothPath(
      Array.from({ length: steps + 1 }, (_, index) => ({
        x: (index / steps) * width,
        y: AREA * 0.55 + Math.sin(index * 0.85) * AREA * 0.16 - index * 2,
      })),
    )
  }, [width])
  return (
    <Animated.View style={style}>
      <Svg height={AREA} width={width}>
        <Path
          d={path}
          fill="none"
          stroke={alpha(palette.text3, 0.5)}
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeWidth={2.5}
        />
      </Svg>
    </Animated.View>
  )
}

/** No data for this range: one quiet line in the chart's own place, over a dashed baseline. */
function Empty({ text, width }: { text: string; width: number }) {
  const palette = usePalette()
  return (
    <View style={styles.center}>
      <View style={[styles.badge, { backgroundColor: palette.sunken }]}>
        <Icon color={palette.text2} name="chart-line-up" size={22} />
      </View>
      <Txt align="center" tone="secondary" variant="footnote">
        {text}
      </Txt>
      <Svg height={2} style={styles.baseline} width={width}>
        <Line stroke={palette.border} strokeDasharray="4 6" strokeWidth={1.5} x1={0} x2={width} y1={1} y2={1} />
      </Svg>
    </View>
  )
}

function Problem({ onRetry, retry, text }: { onRetry: () => void; retry: string; text: string }) {
  const palette = usePalette()
  return (
    <View style={styles.center}>
      <View style={[styles.badge, { backgroundColor: palette.sunken }]}>
        <Icon color={palette.text2} name="chart-line-up" size={22} />
      </View>
      <Txt align="center" tone="secondary" variant="footnote">
        {text}
      </Txt>
      <Button icon="arrow-clockwise" kind="secondary" onPress={onRetry} size="small">
        {retry}
      </Button>
    </View>
  )
}

const styles = StyleSheet.create({
  area: { height: AREA },
  badge: { alignItems: 'center', borderRadius: radius.pill, height: 48, justifyContent: 'center', width: 48 },
  baseline: { bottom: LABEL_ROOM, left: 0, position: 'absolute' },
  card: { gap: space[3] },
  center: { alignItems: 'center', gap: space[2], height: AREA, justifyContent: 'center' },
  controls: { alignItems: 'center', flexDirection: 'row', gap: space[2], justifyContent: 'space-between' },
  fill: { height: AREA },
  /** At least as wide as its word, then an equal share of what is left. */
  grow: { flexBasis: 'auto', flexGrow: 1, flexShrink: 1 },
  ghostText: { borderRadius: radius.sm, opacity: 0.7 },
  glyph: { alignItems: 'center', borderRadius: radius.pill, height: 32, justifyContent: 'center', width: 36 },
  label: { position: 'absolute', width: LABEL_WIDTH },
  off: { opacity: 0.35 },
  pill: {
    alignItems: 'center',
    borderRadius: radius.pill,
    justifyContent: 'center',
    minHeight: 32,
    paddingHorizontal: space[1],
  },
  pillFit: { paddingHorizontal: space[3] },
  pills: { borderRadius: radius.pill, flexDirection: 'row', gap: 2, padding: 3 },
  readout: { gap: space[1] },
  shrink: { flexShrink: 1 },
  readoutLine: { alignItems: 'center', columnGap: space[2], flexDirection: 'row', flexWrap: 'wrap', minHeight: 24 },
})
