import { describe, expect, it } from '@jest/globals'

import type { PricePoint } from '@/features/market/data-access/market-screen'

import {
  barGeometry,
  type Candle,
  candleGeometry,
  chartTime,
  dailyVolumes,
  fingerTime,
  lastHour,
  nearestPoint,
  periodChange,
  priceGeometry,
  smoothPath,
  thinCandles,
  thinPrices,
  thinVolumes,
  totalVolume,
} from './price-chart'

const PRICES: PricePoint[] = [
  [0, 100],
  [1000, 110],
  [2000, 90],
  [3000, 120],
]

describe('price chart', () => {
  it('fits the line into the box: the highest price on top, the lowest at the bottom', () => {
    const geometry = priceGeometry(PRICES, 106, 66)
    expect(geometry).not.toBeNull()
    const ys = geometry?.points.map((point) => point.y) ?? []
    expect(Math.min(...ys)).toBe(3)
    expect(Math.max(...ys)).toBe(63)
    expect(geometry?.points[0]?.x).toBe(3)
    expect(geometry?.points.at(-1)?.x).toBe(103)
    expect(geometry?.line.startsWith('M3.0,')).toBe(true)
  })

  it('draws nothing for one point or no room', () => {
    expect(priceGeometry([[0, 1]], 100, 60)).toBeNull()
    expect(priceGeometry(PRICES, 4, 60)).toBeNull()
  })

  it('keeps a flat price in the middle', () => {
    const geometry = priceGeometry(
      [
        [0, 5],
        [1, 5],
      ],
      100,
      60,
    )
    expect(geometry?.points.every((point) => point.y === 30)).toBe(true)
  })

  it('finds the point under a finger', () => {
    const geometry = priceGeometry(PRICES, 106, 66)
    expect(nearestPoint(geometry?.points ?? [], 40)?.price).toBe(110)
    expect(nearestPoint([], 40)).toBeNull()
  })

  it('thins long series and keeps both ends', () => {
    const long: PricePoint[] = Array.from({ length: 1000 }, (_, index) => [index, index])
    const thin = thinPrices(long, 50)
    expect(thin).toHaveLength(50)
    expect(thin[0]?.[0]).toBe(0)
    expect(thin.at(-1)?.[0]).toBe(999)
  })

  it('tells the change over the period', () => {
    expect(periodChange(PRICES)).toBe(20)
    expect(periodChange([])).toBeNull()
    expect(
      periodChange([
        [0, 0],
        [1, 5],
      ]),
    ).toBeNull()
  })

  it('labels time as the period needs it', () => {
    const at = new Date(2026, 11, 7, 9, 5).getTime()
    expect(chartTime(at, '1d')).toBe('09:05')
    expect(chartTime(at, '7d', 'uk')).toBe('7 груд.')
    expect(chartTime(at, '30d')).toBe('Dec 7')
    expect(chartTime(at, '1y', 'uk')).toBe('груд. 2026')
    expect(chartTime(at, '1h')).toBe('09:05')
    expect(chartTime(at, 'max')).toBe('Dec 2026')
  })

  it('says the day and the time under a finger, the day and the year beyond a month', () => {
    const at = new Date(2026, 11, 9, 15, 15).getTime()
    expect(fingerTime(at, '1d', 'uk')).toBe('9 груд., 15:15')
    expect(fingerTime(at, '30d')).toBe('Dec 9, 15:15')
    expect(fingerTime(at, '1y', 'uk')).toBe('9 груд. 2026')
    expect(fingerTime(at, 'max')).toBe('Dec 9, 2026')
  })

  it('says only the day under a bar that stands for a whole day', () => {
    const at = new Date(2026, 10, 25, 18, 0).getTime()
    expect(fingerTime(at, '30d', 'uk', true)).toBe('25 лист.')
    expect(fingerTime(at, '7d', 'en', true)).toBe('Nov 25')
    expect(fingerTime(at, '1y', 'uk', true)).toBe('25 лист. 2026')
    expect(fingerTime(at, '30d', 'de', true)).not.toContain('18:00')
  })

  it('marks the highest and the lowest point of the range', () => {
    const geometry = priceGeometry(PRICES, 106, 66, 3, { bottom: 18, top: 18 })
    expect(geometry?.high.price).toBe(120)
    expect(geometry?.low.price).toBe(90)
    // Room is left above and below for their figures.
    expect(geometry?.high.y).toBe(18)
    expect(geometry?.low.y).toBe(48)
  })

  it('draws a smooth line that never goes past its points', () => {
    const geometry = priceGeometry(PRICES, 106, 66)
    const path = geometry?.line ?? ''
    expect(path.startsWith('M3.0,')).toBe(true)
    expect(path).toContain('C')
    // Every control point stays between the lowest and the highest point drawn.
    const ys = [...path.matchAll(/,(-?\d+\.\d)/g)].map((match) => Number(match[1]))
    expect(Math.min(...ys)).toBeGreaterThanOrEqual(3)
    expect(Math.max(...ys)).toBeLessThanOrEqual(63)
    expect(smoothPath([{ x: 0, y: 1 }])).toBe('M0.0,1.0')
    expect(smoothPath([])).toBe('')
  })

  it('draws candles: a rise hollow, a fall filled, the wicks at the high and the low', () => {
    const candles: Candle[] = [
      { at: 1, close: 12, high: 14, low: 9, open: 10 },
      { at: 2, close: 8, high: 12, low: 6, open: 12 },
    ]
    const geometry = candleGeometry(candles, 100, 106, { bottom: 3, top: 3 })
    expect(geometry?.candles.map((candle) => candle.up)).toEqual([true, false])
    expect(geometry?.high).toMatchObject({ price: 14, y: 3 })
    expect(geometry?.low).toMatchObject({ price: 6, y: 103 })
    expect(geometry?.candles[0]?.x).toBe(25)
    expect(candleGeometry(candles.slice(0, 1), 100, 100)).toBeNull()
  })

  it('cuts a broken print back to its body, so it cannot flatten the chart or name a false high', () => {
    const candles: Candle[] = [
      { at: 1, close: 2, high: 2.2, low: 0.9, open: 1 },
      { at: 2, close: 1.5, high: 9967, low: 1.4, open: 2 },
      { at: 3, close: 1.8, high: 1.9, low: 0.000_1, open: 1.5 },
    ]
    const geometry = candleGeometry(candles, 90, 100, { bottom: 0, top: 0 })
    expect(geometry?.high.price).toBe(2.2)
    expect(geometry?.low.price).toBe(0.9)
    // The broken wick ends at its body; an ordinary one is kept as it is.
    expect(geometry?.candles[1]?.wickTop).toBe(geometry?.candles[1]?.bodyTop)
    expect(geometry?.candles[0]?.candle.high).toBe(2.2)
  })

  it('merges candles from the newest back, keeping open, close and extremes', () => {
    const candles: Candle[] = Array.from({ length: 5 }, (_, index) => ({
      at: index,
      close: index + 1,
      high: index + 2,
      low: index - 1,
      open: index,
    }))
    expect(thinCandles(candles, 2)).toEqual([
      { at: 1, close: 2, high: 3, low: -1, open: 0 },
      { at: 4, close: 5, high: 6, low: 1, open: 2 },
    ])
    expect(thinCandles(candles, 10)).toBe(candles)
  })

  it('adds volume bars up when it thins them, so the total stays', () => {
    const volumes: PricePoint[] = Array.from({ length: 7 }, (_, index) => [index, 10])
    const thin = thinVolumes(volumes, 3)
    expect(thin).toEqual([
      [0, 10],
      [3, 30],
      [6, 30],
    ])
    expect(totalVolume(thin)).toBe(70)
    expect(totalVolume([])).toBeNull()
  })

  it('draws bars from the bottom and names the tallest', () => {
    const geometry = barGeometry(
      [
        [1, 5],
        [2, 10],
      ],
      100,
      50,
      10,
    )
    expect(geometry?.peak.value).toBe(10)
    expect(geometry?.bars.map((bar) => bar.top)).toEqual([30, 10])
    expect(barGeometry([[1, 0]], 100, 50)).toBeNull()
  })

  it('leaves an interval without trades empty, and keeps a tiny one visible', () => {
    const geometry = barGeometry(
      [
        [1, 0],
        [2, 0.001],
        [3, 100],
      ],
      90,
      50,
    )
    expect(geometry?.bars.map((bar) => bar.top)).toEqual([50, 49, 0])
  })

  it('keeps the last hour and samples a day at a time', () => {
    const HOUR = 3_600_000
    expect(
      lastHour<PricePoint>([
        [0, 1],
        [HOUR, 2],
        [2 * HOUR, 3],
      ]),
    ).toEqual([
      [HOUR, 2],
      [2 * HOUR, 3],
    ])
    const hourly: PricePoint[] = Array.from({ length: 49 }, (_, index) => [index * HOUR, index])
    expect(dailyVolumes(hourly, 7)).toEqual([
      [0, 0],
      [24 * HOUR, 24],
      [48 * HOUR, 48],
    ])
    expect(dailyVolumes(hourly, 1)).toEqual([[48 * HOUR, 48]])
    expect(dailyVolumes([], 7)).toEqual([])
  })
})
