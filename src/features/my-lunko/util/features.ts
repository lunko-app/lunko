// The switches of "My LUNKO" (P-14) for the features this build has. The core — chats, calls,
// security — has no switch. A feature that is off disappears completely and makes no network calls.

export type FeatureKey = 'money' | 'swap' | 'lens' | 'translate' | 'helper'
export type StartTab = 'chats' | 'money' | 'lunko'
export type ModeName = 'messenger' | 'friends' | 'market'

export interface Features {
  /** Money: the tab, the wallet, transfers and payment cards in chats. */
  money: boolean
  /** Swap and stocks: swap, buy and sell. Needs Money. */
  swap: boolean
  /** Lens and analytics: the Lens, the Market section, charts and Living Cards. */
  lens: boolean
  /** On-device translation of incoming messages. */
  translate: boolean
  /** Lunko the helper: the character's stills and hints. */
  helper: boolean
  /** The tab the app opens on (P-14 (9)). */
  startTab: StartTab
}

export const FEATURE_KEYS: readonly FeatureKey[] = ['money', 'swap', 'lens', 'translate', 'helper']

export const ALL_ON: Features = {
  helper: true,
  lens: true,
  money: true,
  startTab: 'chats',
  swap: true,
  translate: true,
}

/** The three ready modes (P-14 (8), C-81). None of them touches the core. */
export const MODES: Record<ModeName, Omit<Features, 'startTab'> & { startTab: StartTab }> = {
  friends: { helper: false, lens: false, money: true, startTab: 'chats', swap: false, translate: true },
  market: { ...ALL_ON, startTab: 'money' },
  messenger: { helper: false, lens: false, money: false, startTab: 'chats', swap: false, translate: false },
}

export const MODE_NAMES: readonly ModeName[] = ['messenger', 'friends', 'market']

/** The mode the switches match exactly, if any. */
/** The ready mode whose switches match; the start tab is a choice of its own (P-14 (9)). */
export function currentMode(features: Features): ModeName | null {
  return MODE_NAMES.find((mode) => FEATURE_KEYS.every((key) => MODES[mode][key] === features[key])) ?? null
}

/** Swap needs a wallet: with Money off it is hidden whatever its own switch says. */
export function swapVisible(features: Features): boolean {
  return features.money && features.swap
}

/** The start tab falls back to Chats when the chosen tab is switched off. */
export function effectiveStartTab(features: Features): StartTab {
  if (features.startTab === 'money' && !features.money) return 'chats'
  if (features.startTab === 'lunko' && !features.lens) return 'chats'
  return features.startTab
}

export function parseFeatures(saved: string | undefined): Features {
  if (!saved) return ALL_ON
  try {
    const value = JSON.parse(saved) as Partial<Record<keyof Features, unknown>>
    const flag = (key: FeatureKey) => (typeof value[key] === 'boolean' ? (value[key] as boolean) : ALL_ON[key])
    const startTab: StartTab =
      value.startTab === 'money' || value.startTab === 'lunko' || value.startTab === 'chats' ? value.startTab : 'chats'
    return {
      helper: flag('helper'),
      lens: flag('lens'),
      money: flag('money'),
      startTab,
      swap: flag('swap'),
      translate: flag('translate'),
    }
  } catch {
    return ALL_ON
  }
}
