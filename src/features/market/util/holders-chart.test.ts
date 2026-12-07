import { describe, expect, it } from '@jest/globals'
import type { HoldersPoint } from '@/features/market/data-access/token-details'

import { chartPaths, holdersChange, thinPoints } from './holders-chart'

const DAY = 86_400_000
const series = (counts: number[]): HoldersPoint[] => counts.map((count, index) => ({ at: index * DAY, count }))

describe('holder-count chart', () => {
  it('thins a long series evenly and keeps the first and the last point', () => {
    const long = series(Array.from({ length: 451 }, (_, index) => 1000 + index))
    const thin = thinPoints(long, 120)
    expect(thin).toHaveLength(120)
    expect(thin[0]).toEqual(long[0])
    expect(thin.at(-1)).toEqual(long.at(-1))
    expect(thinPoints(series([1, 2, 3]), 120)).toHaveLength(3)
  })

  it('draws nothing without two points or without room', () => {
    expect(chartPaths(series([5]), 300, 56)).toBeNull()
    expect(chartPaths(series([5, 6]), 0, 56)).toBeNull()
  })

  it('draws a line from the first to the last point, rising to the top edge', () => {
    const paths = chartPaths(series([10, 20, 30]), 104, 56)
    expect(paths?.line).toBe('M2.0,54.0L52.0,28.0L102.0,2.0')
    expect(paths?.area).toBe('M2.0,54.0L52.0,28.0L102.0,2.0L102.0,56L2.0,56Z')
  })

  it('draws a flat count as a flat line in the middle', () => {
    expect(chartPaths(series([7, 7]), 104, 56)?.line).toBe('M2.0,28.0L102.0,28.0')
  })

  it('reports the change over the range', () => {
    expect(holdersChange(series([52790, 52700, 52865]))).toEqual({ delta: 75, from: 52790, since: 0, to: 52865 })
    expect(holdersChange(series([1]))).toBeNull()
  })
})
