import { useStore } from '@nanostores/react'
import { atom } from 'nanostores'
import { createContext, type ReactNode, useContext, useEffect, useMemo } from 'react'
import { useColorScheme } from 'react-native'
import { openPhoneStore } from '@/adapters/storage/phone-store'

import { TOKENS } from '@/ui/tokens.generated'

// The look of the app: a base — light Daylight or plum Twilight — a
// theme colour, a chat wallpaper, message text size & weight, and the icon style. Theme, wallpaper,
// text and icon choices stay strictly on this phone. Money buttons, amounts, payment
// review cards, receipts, states, risk and market colours never change with the look.

export type BaseName = 'daylight' | 'twilight'
export type BaseChoice = BaseName | 'system'
export type ThemeName = (typeof TOKENS.themes.order)[number]
export type WallpaperName = (typeof TOKENS.wallpaper.order)[number]
export type TextStep = 0 | 1 | 2 | 3 | 4
export type TextWeight = (typeof TOKENS.customization.textWeights)[number]
export type IconStyle = (typeof TOKENS.customization.iconStyles)[number]
export type MoodName = keyof typeof TOKENS.color.daylight.mood
export type MarketName = keyof typeof TOKENS.color.daylight.market
export type AccentName = keyof typeof TOKENS.color.daylight.accent

export const THEME_NAMES: readonly ThemeName[] = TOKENS.themes.order
export const WALLPAPER_NAMES: readonly WallpaperName[] = TOKENS.wallpaper.order
export const TEXT_STEPS: readonly TextStep[] = [0, 1, 2, 3, 4]
export const TEXT_WEIGHTS: readonly TextWeight[] = TOKENS.customization.textWeights
export const ICON_STYLES: readonly IconStyle[] = TOKENS.customization.iconStyles

export const DEFAULT_THEME: ThemeName = TOKENS.themes.default as ThemeName
export const DEFAULT_WALLPAPER: WallpaperName = TOKENS.wallpaper.default as WallpaperName
export const DEFAULT_TEXT_STEP: TextStep = TOKENS.customization.defaultTextStep as TextStep
export const DEFAULT_TEXT_WEIGHT: TextWeight = TOKENS.customization.defaultTextWeight as TextWeight
export const DEFAULT_ICON_STYLE: IconStyle = TOKENS.customization.defaultIconStyle as IconStyle

export interface LookChoice {
  base: BaseChoice
  theme: ThemeName
  wallpaper: WallpaperName
  photoUri: string | null
  photoBlur: number
  photoDim: number
  textStep: TextStep
  textWeight: TextWeight
  iconStyle: IconStyle
}

export const DEFAULT_LOOK_CHOICE: LookChoice = Object.freeze({
  base: 'system',
  iconStyle: DEFAULT_ICON_STYLE,
  photoBlur: TOKENS.wallpaper.photo.blurDefault,
  photoDim: TOKENS.wallpaper.photo.dimDefault,
  photoUri: null,
  textStep: DEFAULT_TEXT_STEP,
  textWeight: DEFAULT_TEXT_WEIGHT,
  theme: DEFAULT_THEME,
  wallpaper: DEFAULT_WALLPAPER,
})

export function clampPhotoBlur(value: number): number {
  if (!Number.isFinite(value)) return TOKENS.wallpaper.photo.blurDefault
  return Math.round(Math.min(TOKENS.wallpaper.photo.blurMax, Math.max(TOKENS.wallpaper.photo.blurMin, value)))
}

export function minPhotoDim(base: BaseName): number {
  return base === 'twilight' ? TOKENS.wallpaper.photo.dimMinTwilight : TOKENS.wallpaper.photo.dimMinDaylight
}

export function clampPhotoDim(value: number, base?: BaseName): number {
  if (!Number.isFinite(value)) return TOKENS.wallpaper.photo.dimDefault
  const floor = base
    ? minPhotoDim(base)
    : Math.min(TOKENS.wallpaper.photo.dimMinDaylight, TOKENS.wallpaper.photo.dimMinTwilight)
  const clamped = Math.min(TOKENS.wallpaper.photo.dimMax, Math.max(floor, value))
  return Math.round(clamped * 100) / 100
}

export function effectivePhotoDim(dim: number, base: BaseName): number {
  return clampPhotoDim(Math.max(dim, minPhotoDim(base)), base)
}

export function parseLookChoice(raw: string | undefined): LookChoice {
  if (!raw) return { ...DEFAULT_LOOK_CHOICE }
  try {
    const saved = JSON.parse(raw) as Partial<Record<keyof LookChoice, unknown>>
    const base: BaseChoice =
      saved.base === 'daylight' || saved.base === 'twilight' || saved.base === 'system' ? saved.base : 'system'
    const theme = THEME_NAMES.includes(saved.theme as ThemeName) ? (saved.theme as ThemeName) : DEFAULT_THEME
    const photoUri = typeof saved.photoUri === 'string' && saved.photoUri.length > 0 ? saved.photoUri : null
    const rawWallpaper = WALLPAPER_NAMES.includes(saved.wallpaper as WallpaperName)
      ? (saved.wallpaper as WallpaperName)
      : DEFAULT_WALLPAPER
    const wallpaper: WallpaperName = rawWallpaper === 'photo' && !photoUri ? DEFAULT_WALLPAPER : rawWallpaper
    const photoBlur =
      typeof saved.photoBlur === 'number' ? clampPhotoBlur(saved.photoBlur) : TOKENS.wallpaper.photo.blurDefault
    const photoDim =
      typeof saved.photoDim === 'number' ? clampPhotoDim(saved.photoDim) : TOKENS.wallpaper.photo.dimDefault
    const textStep = TEXT_STEPS.includes(saved.textStep as TextStep) ? (saved.textStep as TextStep) : DEFAULT_TEXT_STEP
    const textWeight = TEXT_WEIGHTS.includes(saved.textWeight as TextWeight)
      ? (saved.textWeight as TextWeight)
      : DEFAULT_TEXT_WEIGHT
    const iconStyle = ICON_STYLES.includes(saved.iconStyle as IconStyle)
      ? (saved.iconStyle as IconStyle)
      : DEFAULT_ICON_STYLE
    return {
      base,
      iconStyle,
      photoBlur,
      photoDim,
      photoUri,
      textStep,
      textWeight,
      theme,
      wallpaper,
    }
  } catch {
    return { ...DEFAULT_LOOK_CHOICE }
  }
}

const storage = openPhoneStore('lunko-look')
const STORE_KEY = 'look'

const $choice = atom<LookChoice>(parseLookChoice(storage.getString?.(STORE_KEY)))

// The older screens style themselves through Uniwind classes; keep its light or dark in step.
function syncUniwind(base: BaseChoice) {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { Uniwind } = require('uniwind') as typeof import('uniwind')
    Uniwind?.setTheme?.(base === 'twilight' ? 'dark' : base === 'daylight' ? 'light' : 'system')
  } catch {
    // Headless Jest environments without Uniwind runtime ignore theme sync.
  }
}
syncUniwind($choice.get().base)

function save(choice: LookChoice) {
  $choice.set(choice)
  storage.set?.(STORE_KEY, JSON.stringify(choice))
  syncUniwind(choice.base)
}

export function getLookChoice(): LookChoice {
  return $choice.get()
}

export function setBase(base: BaseChoice) {
  save({ ...$choice.get(), base })
}

export function setThemeColor(theme: ThemeName) {
  save({ ...$choice.get(), theme })
}

export function setWallpaper(wallpaper: WallpaperName) {
  const current = $choice.get()
  if (wallpaper === 'photo' && !current.photoUri) return
  save({ ...current, wallpaper })
}

export function setWallpaperPhoto(photoUri: string | null) {
  const current = $choice.get()
  if (photoUri) {
    save({ ...current, photoUri, wallpaper: 'photo' })
    return
  }
  save({
    ...current,
    photoUri: null,
    wallpaper: current.wallpaper === 'photo' ? DEFAULT_WALLPAPER : current.wallpaper,
  })
}

export function setPhotoTuning(tuning: { blur?: number; dim?: number }) {
  const current = $choice.get()
  save({
    ...current,
    photoBlur: tuning.blur === undefined ? current.photoBlur : clampPhotoBlur(tuning.blur),
    photoDim: tuning.dim === undefined ? current.photoDim : clampPhotoDim(tuning.dim),
  })
}

export function setTextStep(textStep: TextStep) {
  save({ ...$choice.get(), textStep })
}

export function setTextWeight(textWeight: TextWeight) {
  save({ ...$choice.get(), textWeight })
}

export function setIconStyle(iconStyle: IconStyle) {
  save({ ...$choice.get(), iconStyle })
}

export function resetLook() {
  save({ ...DEFAULT_LOOK_CHOICE })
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
  /** Money buttons: the same in every theme. */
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

// Inside a payment review card or receipt, neither the theme colour
// nor the chosen icon style applies: every payment check and receipt stays pixel-identical.
const MoneyLookNeutral = createContext(false)

export function MoneyLookScope({ children }: { children: ReactNode }) {
  return <MoneyLookNeutral.Provider value>{children}</MoneyLookNeutral.Provider>
}

export function useMoneyNeutral(): boolean {
  return useContext(MoneyLookNeutral)
}

/** The palette for the person's choice of base and theme; "system" follows the phone. */
export function useLook(): Look {
  const choice = useStore($choice)
  const scheme = useColorScheme()
  const moneyNeutral = useMoneyNeutral()
  const base: BaseName = choice.base === 'system' ? (scheme === 'dark' ? 'twilight' : 'daylight') : choice.base
  const themeName: ThemeName = moneyNeutral ? DEFAULT_THEME : choice.theme
  const palette = useMemo(() => paletteFor(base, themeName), [base, themeName])
  return { choice, palette }
}

export function usePalette(): Palette {
  return useLook().palette
}

export function useIconStyle(): IconStyle {
  const choice = useStore($choice)
  const moneyNeutral = useMoneyNeutral()
  return moneyNeutral ? DEFAULT_ICON_STYLE : choice.iconStyle
}

/** Keeps the window behind the app the colour of the canvas, so no white flash shows between screens. */
export function useSystemBackground(palette: Palette) {
  useEffect(() => {
    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const SystemUI = require('expo-system-ui') as typeof import('expo-system-ui')
      SystemUI.setBackgroundColorAsync(palette.canvas).catch(() => undefined)
    } catch {
      // Headless Jest environments without Expo native modules ignore window colour sync.
    }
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
export const wallpaperTokens = TOKENS.wallpaper
export const customization = TOKENS.customization

export interface ChromeInsets {
  topConsumed: boolean
  bottomOverlay: number
  /** Room under the status bar for the folded top bar's handle. */
  topOverlay: number
}

const $chromeInsets = atom<ChromeInsets>({ bottomOverlay: 0, topConsumed: false, topOverlay: 0 })

export function setChromeInsets(next: ChromeInsets) {
  const current = $chromeInsets.get()
  if (
    current.topConsumed === next.topConsumed &&
    current.bottomOverlay === next.bottomOverlay &&
    current.topOverlay === next.topOverlay
  )
    return
  $chromeInsets.set(next)
}

export function useChromeInsets(): ChromeInsets {
  return useStore($chromeInsets)
}
