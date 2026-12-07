import { describe, expect, it } from '@jest/globals'

import type { PricePoint } from '@/features/market/data-access/market-screen'

import { chartTime, nearestPoint, periodChange, priceGeometry, thinPrices } from './price-chart'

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
  })
})
