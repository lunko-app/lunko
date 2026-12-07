import { useStore } from '@nanostores/react'
import * as SystemUI from 'expo-system-ui'
import { atom } from 'nanostores'
import { useEffect, useMemo } from 'react'
import { useColorScheme } from 'react-native'
import { createMMKV } from 'react-native-mmkv'
import { Uniwind } from 'uniwind'

import { TOKENS } from '@/ui/tokens.generated'

// The look of the app (B-02, B-08, B-09): a base — light Daylight or plum Twilight — and a theme
// colour the person picks in "Menu". The theme paints only the accent role: the main non-money
// button, send, links, selection, focus, the active tab, the outgoing bubble and the Veil light.
// Money buttons, amounts, states, risk and market colours never change with the theme.

export type BaseName = 'daylight' | 'twilight'
export type BaseChoice = BaseName | 'system'
export type ThemeName = (typeof TOKENS.themes.order)[number]
export type MoodName = keyof typeof TOKENS.color.daylight.mood
export type MarketName = keyof typeof TOKENS.color.daylight.market
export type AccentName = keyof typeof TOKENS.color.daylight.accent

export const THEME_NAMES: readonly ThemeName[] = TOKENS.themes.order
const DEFAULT_THEME: ThemeName = TOKENS.themes.default as ThemeName

interface LookChoice {
  base: BaseChoice
  theme: ThemeName
}

const storage = createMMKV({ id: 'lunko-look' })
const STORE_KEY = 'look'

function readChoice(): LookChoice {
  try {
    const saved = JSON.parse(storage.getString(STORE_KEY) ?? '{}') as Partial<LookChoice>
    const base: BaseChoice =
      saved.base === 'daylight' || saved.base === 'twilight' || saved.base === 'system' ? saved.base : 'system'
    const theme = THEME_NAMES.includes(saved.theme as ThemeName) ? (saved.theme as ThemeName) : DEFAULT_THEME
    return { base, theme }
  } catch {
    return { base: 'system', theme: DEFAULT_THEME }
  }
}

const $choice = atom<LookChoice>(readChoice())

// The older screens style themselves through Uniwind classes; keep its light or dark in step.
function syncUniwind(base: BaseChoice) {
  Uniwind.setTheme(base === 'twilight' ? 'dark' : base === 'daylight' ? 'light' : 'system')
}
syncUniwind($choice.get().base)

function save(choice: LookChoice) {
  $choice.set(choice)
  storage.set(STORE_KEY, JSON.stringify(choice))
  syncUniwind(choice.base)
}

export function setBase(base: BaseChoice) {
  save({ ...$choice.get(), base })
}

export function setThemeColor(theme: ThemeName) {
  save({ ...$choice.get(), theme })
}

export interface Palette {
  base: BaseName
  dark: boolean
  themeName: ThemeName
  /** Screen background, cards, raised panels and wells. */
  canvas: string
  surface: string
  raised: string
  sunken: string
  scrim: string
  /** Text: primary (ink), secondary, tertiary (hints), inverse. */
  text: string
  text2: string
  text3: string
  inverse: string
  border: string
  borderStrong: string
  focus: string
  /** The theme's accent: main non-money button, links, selection, the Veil light. */
  accent: string
  onAccent: string
  accentText: string
  accentTint: string
  accentFill: string
  glow: string
  /** Money buttons: the same in every theme (B-09 (4)). */
  money: string
  onMoney: string
  send: string
  onSend: string
  danger: string
  onDanger: string
  bubbleIn: string
  bubbleOut: string
  bubbleText: string
  bubbleMeta: string
  mood: (typeof TOKENS.color)[BaseName]['mood']
  market: (typeof TOKENS.color)[BaseName]['market']
  semantic: (typeof TOKENS.color)[BaseName]['semantic']
  accents: (typeof TOKENS.color)[BaseName]['accent']
  brand: typeof TOKENS.color.brand
}

export function paletteFor(base: BaseName, themeName: ThemeName): Palette {
  const color = TOKENS.color[base]
  const theme = color.theme[themeName]
  return {
    accent: theme.action,
    accentFill: theme.fill,
    accentText: theme.text,
    accentTint: theme.tint,
    accents: color.accent,
    base,
    border: color.border.subtle,
    borderStrong: color.border.strong,
    brand: TOKENS.color.brand,
    bubbleIn: color.bubble.in,
    bubbleMeta: color.bubble.meta,
    bubbleOut: theme.bubbleOut,
    bubbleText: color.bubble.text,
    canvas: color.bg.canvas,
    danger: color.action.danger,
    dark: base === 'twilight',
    focus: theme.focus,
    glow: theme.glow,
    inverse: color.text.inverse,
    market: color.market,
    money: color.action.money,
    mood: color.mood,
    onAccent: theme.on,
    onDanger: color.action.onDanger,
    onMoney: color.action.onMoney,
    onSend: color.action.onSend,
    raised: color.bg.raised,
    scrim: color.bg.scrim,
    semantic: color.semantic,
    send: color.action.send,
    sunken: color.bg.sunken,
    surface: color.bg.surface,
    text: color.text.primary,
    text2: color.text.secondary,
    text3: color.text.tertiary,
    themeName,
  }
}

export interface Look {
  choice: LookChoice
  palette: Palette
}

/** The palette for the person's choice of base and theme; "system" follows the phone. */
export function useLook(): Look {
  const choice = useStore($choice)
  const scheme = useColorScheme()
  const base: BaseName = choice.base === 'system' ? (scheme === 'dark' ? 'twilight' : 'daylight') : choice.base
  const palette = useMemo(() => paletteFor(base, choice.theme), [base, choice.theme])
  return { choice, palette }
}

export function usePalette(): Palette {
  return useLook().palette
}

/** Keeps the window behind the app the colour of the canvas, so no white flash shows between screens. */
export function useSystemBackground(palette: Palette) {
  useEffect(() => {
    SystemUI.setBackgroundColorAsync(palette.canvas).catch(() => undefined)
  }, [palette.canvas])
}

/** A colour with an alpha, from a #RRGGBB token and a share 0–1 (the Veil mixes only existing colours). */
export function alpha(hex: string, share: number): string {
  const value = Math.round(Math.min(1, Math.max(0, share)) * 255)
  return `${hex.slice(0, 7)}${value.toString(16).padStart(2, '0')}`
}

export const space = TOKENS.space
export const radius = TOKENS.radius
export const type = TOKENS.type
export const motion = TOKENS.motion
export const veil = TOKENS.veil
export const layout = TOKENS.layout
export const shadow = TOKENS.shadow
