import { atom } from 'nanostores'

/** When the latest share reached the app, as performance.now(). */
export const $shareReceivedAt = atom<number | null>(null)

type PerformanceWithStartup = Performance & { rnStartupTiming?: { startTime?: number | null } }

/**
 * How long the app had been running when a share reached it, in milliseconds since React Native
 * started. A small value means the share started the app, so it includes the cold start. Null when
 * the platform does not report the start.
 */
export function appRunningMs(receivedAt: number): number | null {
  const startTime = (performance as PerformanceWithStartup).rnStartupTiming?.startTime
  if (!startTime) return null
  const elapsed = receivedAt - startTime
  return elapsed >= 0 ? Math.round(elapsed) : null
}
