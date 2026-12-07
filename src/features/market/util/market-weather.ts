import type { IconName } from '@/ui/icon'

// The market colour (L-02, LIVING_COLORS «Колір ринку»): the change of the world's market cap over
// 24 hours as weather. Thresholds are the starting hypothesis of LIVING_COLORS until they are
// calibrated on 90 days of history. A fall is weather, never an alarm: there is no coral here.

export type MarketWeather = 'sunny' | 'calm' | 'cloudy' | 'rainy'

const ORDER: readonly MarketWeather[] = ['rainy', 'cloudy', 'calm', 'sunny']
const SUNNY_FROM = 3.0
const CLOUDY_UP_TO = -1.5
const RAINY_UP_TO = -5.0
/** A boundary is crossed only with this margin, so the weather does not flicker (percentage points). */
export const HYSTERESIS = 0.3
const HOUR = 3_600_000

export const WEATHER_ICON: Record<MarketWeather, IconName> = {
  calm: 'cloud-sun',
  cloudy: 'cloud',
  rainy: 'cloud-rain',
  sunny: 'sun',
}

function plainWeather(change: number): MarketWeather {
  if (change >= SUNNY_FROM) return 'sunny'
  if (change <= RAINY_UP_TO) return 'rainy'
  if (change <= CLOUDY_UP_TO) return 'cloudy'
  return 'calm'
}

/** The weather for a change; with the weather shown before, a boundary must be passed by the margin. */
export function marketWeather(change: number, previous: MarketWeather | null = null): MarketWeather {
  const plain = plainWeather(change)
  if (!previous || plain === previous) return plain
  const up = ORDER.indexOf(plain) > ORDER.indexOf(previous)
  return plainWeather(up ? change - HYSTERESIS : change + HYSTERESIS) === previous ? previous : plain
}

/** How fresh the numbers are: older than an hour reads quiet, older than a day is not shown (A-10). */
export function weatherFreshness(asOf: string, now: number = Date.now()): 'fresh' | 'quiet' | 'expired' {
  const age = now - Date.parse(asOf)
  if (!Number.isFinite(age) || age > 24 * HOUR) return 'expired'
  return age > HOUR ? 'quiet' : 'fresh'
}
