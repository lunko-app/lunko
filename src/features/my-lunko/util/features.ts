// The switches and ready modes of "My LUNKO":
// The core — chats, calls, security — has no off switch. Ready modes are pure data (`MODE_DEFINITIONS`),
// never per-mode branching in functions. In "Wallet only" (`wallet`), Chats remain active in Menu with an
// unread counter while the bar shows Money · Lunko · Menu and Lunko starts in Quiet.

export type FeatureKey = 'money' | 'swap' | 'lens' | 'translate' | 'helper'
export type StartTab = 'chats' | 'money' | 'lunko'
export type BarTab = 'chats' | 'money' | 'lunko' | 'menu'
export type LunkoPosition = 'around' | 'quiet' | 'off'
export type ModeName = 'messenger' | 'friends' | 'market' | 'wallet'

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
  /** The tab the app opens on. */
  startTab: StartTab
}

export interface ModeDefinition {
  readonly switches: Readonly<Record<FeatureKey, boolean>>
  readonly startTab: StartTab
  readonly barTabs: readonly BarTab[]
  readonly chatsInMenuWithCounter: boolean
  readonly defaultLunkoPosition: LunkoPosition
}

export const FEATURE_KEYS: readonly FeatureKey[] = ['money', 'swap', 'lens', 'translate', 'helper']

export const MODE_NAMES: readonly ModeName[] = ['messenger', 'friends', 'market', 'wallet']

/** Declarative table of the four ready modes. */
export const MODE_DEFINITIONS: Readonly<Record<ModeName, ModeDefinition>> = Object.freeze({
  friends: Object.freeze({
    barTabs: Object.freeze(['chats', 'money', 'menu'] as const),
    chatsInMenuWithCounter: false,
    defaultLunkoPosition: 'quiet',
    startTab: 'chats',
    switches: Object.freeze({
      helper: false,
      lens: false,
      money: true,
      swap: false,
      translate: true,
    }),
  }),
  market: Object.freeze({
    barTabs: Object.freeze(['chats', 'money', 'lunko', 'menu'] as const),
    chatsInMenuWithCounter: false,
    defaultLunkoPosition: 'around',
    startTab: 'money',
    switches: Object.freeze({
      helper: true,
      lens: true,
      money: true,
      swap: true,
      translate: true,
    }),
  }),
  messenger: Object.freeze({
    barTabs: Object.freeze(['chats', 'menu'] as const),
    chatsInMenuWithCounter: false,
    defaultLunkoPosition: 'off',
    startTab: 'chats',
    switches: Object.freeze({
      helper: false,
      lens: false,
      money: false,
      swap: false,
      translate: false,
    }),
  }),
  wallet: Object.freeze({
    barTabs: Object.freeze(['money', 'lunko', 'menu'] as const),
    chatsInMenuWithCounter: true,
    defaultLunkoPosition: 'quiet',
    startTab: 'money',
    switches: Object.freeze({
      helper: true,
      lens: true,
      money: true,
      swap: true,
      translate: false,
    }),
  }),
})

export const ALL_ON: Features = {
  ...MODE_DEFINITIONS.market.switches,
  startTab: 'chats',
}

function projectModeFeatures(definition: ModeDefinition): Features {
  return {
    helper: definition.switches.helper,
    lens: definition.switches.lens,
    money: definition.switches.money,
    startTab: definition.startTab,
    swap: definition.switches.swap,
    translate: definition.switches.translate,
  }
}

/** Feature presets projected directly from `MODE_DEFINITIONS`. None of them touches the core. */
export const MODES: Record<ModeName, Omit<Features, 'startTab'> & { startTab: StartTab }> = Object.fromEntries(
  MODE_NAMES.map((name) => [name, projectModeFeatures(MODE_DEFINITIONS[name])]),
) as Record<ModeName, Omit<Features, 'startTab'> & { startTab: StartTab }>

const START_TAB_REQUIREMENT: Readonly<Record<StartTab, FeatureKey | null>> = {
  chats: null,
  lunko: 'lens',
  money: 'money',
}

const DEFAULT_BAR_TABS: readonly BarTab[] = ['chats', 'money', 'lunko', 'menu']

const BAR_TAB_REQUIREMENT: Readonly<Record<BarTab, FeatureKey | null>> = {
  chats: null,
  lunko: 'lens',
  menu: null,
  money: 'money',
}

/** The ready mode whose switches match; the start tab is a choice of its own. */
export function currentMode(features: Features): ModeName | null {
  return (
    MODE_NAMES.find((mode) => FEATURE_KEYS.every((key) => MODE_DEFINITIONS[mode].switches[key] === features[key])) ??
    null
  )
}

export function modeDefinition(features: Features): ModeDefinition | null {
  const matched = currentMode(features)
  return matched ? MODE_DEFINITIONS[matched] : null
}

/** Visible bar tabs derived from the declarative mode definition and active feature switches. */
export function effectiveBarTabs(features: Features): readonly BarTab[] {
  const candidateTabs = modeDefinition(features)?.barTabs ?? DEFAULT_BAR_TABS
  return candidateTabs.filter((tab) => {
    const required = BAR_TAB_REQUIREMENT[tab]
    return required === null || features[required]
  })
}

/** Whether Chats move into Menu with an unread badge instead of sitting on the primary bar. */
export function chatsInMenuWithCounter(features: Features): boolean {
  return modeDefinition(features)?.chatsInMenuWithCounter ?? false
}

/** Default Lunko character presence for the active mode or custom switch set. */
export function defaultLunkoPosition(features: Features): LunkoPosition {
  return modeDefinition(features)?.defaultLunkoPosition ?? (features.helper ? 'around' : 'off')
}

/** Swap needs a wallet: with Money off it is hidden whatever its own switch says. */
export function swapVisible(features: Features): boolean {
  return features.money && features.swap
}

/**
 * Market and the asset pages are Living Cards on Money's data: with Money or "Lens, Market and Living Cards" off,
 * neither opens by any path.
 */
export function marketVisible(features: Features): boolean {
  return features.money && features.lens
}

/** The start tab falls back to Chats when the chosen tab's required feature is switched off. */
export function effectiveStartTab(features: Features): StartTab {
  const required = START_TAB_REQUIREMENT[features.startTab]
  return required !== null && !features[required] ? 'chats' : features.startTab
}

const VALID_START_TABS: ReadonlySet<string> = new Set<StartTab>(['chats', 'money', 'lunko'])

export function parseFeatures(saved: string | undefined): Features {
  if (!saved) return ALL_ON
  try {
    const value = JSON.parse(saved) as Partial<Record<keyof Features, unknown>>
    const flag = (key: FeatureKey) => (typeof value[key] === 'boolean' ? (value[key] as boolean) : ALL_ON[key])
    const startTab: StartTab =
      typeof value.startTab === 'string' && VALID_START_TABS.has(value.startTab)
        ? (value.startTab as StartTab)
        : 'chats'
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
