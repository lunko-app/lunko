import type { CardState, SignalLevel } from '@/features/market/util/risk-signals'
import type { IconName } from '@/ui/icon'
import type { Palette } from '@/ui/look'

// Living Colors on market screens (L-01, A-11): a level takes the mood colour, always with an icon
// and words. A price that falls is "rainy", not coral: coral means danger only (L-02). A check
// without a result is quiet: it does not count, so it takes no state colour.

export function levelTone(palette: Palette, level: SignalLevel) {
  if (level === 'danger') return palette.mood.danger
  if (level === 'caution') return palette.mood.caution
  if (level === 'unknown') return palette.mood.quiet
  return palette.mood.calm
}

export function stateTone(palette: Palette, state: CardState) {
  return levelTone(palette, state === 'calm' ? 'ok' : state)
}

export const LEVEL_ICON: Record<SignalLevel, IconName> = {
  caution: 'warning-circle',
  danger: 'warning',
  ok: 'check-circle',
  unknown: 'question',
}

export const STATE_ICON: Record<CardState, IconName> = {
  calm: 'check-circle',
  caution: 'warning-circle',
  danger: 'warning',
}

/** The colour and arrow of a price change: up is calm green, down is rainy blue. */
export function changeTone(palette: Palette, change: number): { color: string; icon: IconName } {
  return change >= 0
    ? { color: palette.market.calm.text, icon: 'trend-up' }
    : { color: palette.market.rainy.text, icon: 'trend-down' }
}
