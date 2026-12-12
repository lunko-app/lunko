import { beforeEach, describe, expect, it, jest } from '@jest/globals'
import { createElement, type ReactElement } from 'react'

import { forgetLocalWallpaper, pickLocalWallpaperPhoto } from '@/adapters/wallpaper/local-wallpaper'
import {
  clampPhotoBlur,
  clampPhotoDim,
  DEFAULT_LOOK_CHOICE,
  effectivePhotoDim,
  getLookChoice,
  ICON_STYLES,
  minPhotoDim,
  MoneyLookScope,
  paletteFor,
  parseLookChoice,
  resetLook,
  setBase,
  setIconStyle,
  setPhotoTuning,
  setTextStep,
  setTextWeight,
  setThemeColor,
  setWallpaper,
  setWallpaperPhoto,
  TEXT_STEPS,
  TEXT_WEIGHTS,
  THEME_NAMES,
  useIconStyle,
  usePalette,
  WALLPAPER_NAMES,
} from '@/ui/look'
import { fontFamily, messageTextStyle, textStyle } from '@/ui/text'

jest.mock('react-native-mmkv', () => {
  const memory = new Map<string, Map<string, string>>()
  return {
    createMMKV: ({ id }: { id: string }) => {
      if (!memory.has(id)) memory.set(id, new Map())
      const store = memory.get(id)!
      return {
        clearAll: () => store.clear(),
        getString: (k: string) => store.get(k),
        set: (k: string, v: string) => store.set(k, v),
      }
    },
  }
})
jest.mock('uniwind', () => ({ Uniwind: { setTheme: jest.fn() } }))
jest.mock('expo-system-ui', () => ({ setBackgroundColorAsync: async () => undefined }))

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { renderToStaticMarkup } = require('react-dom/server') as {
  renderToStaticMarkup: (element: ReactElement) => string
}

describe('My LUNKO Look, Wallpaper Clamping, Typography & Money Invariance (T-174)', () => {
  beforeEach(() => {
    resetLook()
  })

  it('starts on Violet, Veil, 100 % Regular text and Outline icons, and rejects red themes', () => {
    expect(THEME_NAMES).toEqual(['violet', 'blue', 'sky', 'mint', 'green', 'yellow', 'orange', 'pink'])
    expect(THEME_NAMES).not.toContain('red')
    expect(WALLPAPER_NAMES).toEqual(['veil', 'glow', 'waves', 'dots', 'clean', 'photo'])
    expect(parseLookChoice(undefined)).toEqual(DEFAULT_LOOK_CHOICE)
    expect(parseLookChoice('broken json')).toEqual(DEFAULT_LOOK_CHOICE)
  })

  it('falls back from photo wallpaper to veil when no local photo URI is present', () => {
    const parsed = parseLookChoice(JSON.stringify({ photoUri: null, wallpaper: 'photo' }))
    expect(parsed.wallpaper).toBe('veil')

    setWallpaper('photo')
    expect(getLookChoice().wallpaper).toBe('veil')

    setWallpaperPhoto('file:///data/user/0/app.lunko.dev/files/my-lunko-wallpaper/w.jpg')
    expect(getLookChoice().wallpaper).toBe('photo')
    setWallpaperPhoto(null)
    expect(getLookChoice().wallpaper).toBe('veil')
  })

  it('enforces photo blur (12..28) and dimming contrast floors (>= 0.64 Daylight, >= 0.62 Twilight)', () => {
    expect(clampPhotoBlur(2)).toBe(12)
    expect(clampPhotoBlur(99)).toBe(28)
    expect(minPhotoDim('daylight')).toBeGreaterThanOrEqual(0.64)
    expect(minPhotoDim('twilight')).toBeGreaterThanOrEqual(0.62)
    expect(effectivePhotoDim(0.1, 'daylight')).toBe(minPhotoDim('daylight'))
    expect(effectivePhotoDim(0.1, 'twilight')).toBe(minPhotoDim('twilight'))
    expect(clampPhotoDim(0.99, 'daylight')).toBe(0.86)

    setPhotoTuning({ blur: 4, dim: 0.2 })
    expect(getLookChoice().photoBlur).toBe(12)
    expect(effectivePhotoDim(getLookChoice().photoDim, 'daylight')).toBeGreaterThanOrEqual(0.64)
  })

  it('maps Onest 400/500/600/700/800 to static TTF families and leaves standard UI textStyle untouched', () => {
    expect(fontFamily(400)).toBe('Onest-Regular')
    expect(fontFamily(500)).toBe('Onest-Medium')
    expect(fontFamily(600)).toBe('Onest-SemiBold')
    expect(fontFamily(700)).toBe('Onest-Bold')
    expect(fontFamily(800)).toBe('Onest-ExtraBold')

    const amountBefore = textStyle('amount')
    const calloutBefore = textStyle('callout')
    setTextStep(4)
    setTextWeight(400)
    expect(textStyle('amount')).toEqual(amountBefore)
    expect(textStyle('callout')).toEqual(calloutBefore)

    const lightSmall = messageTextStyle('body', 0, 400)
    const boldLarge = messageTextStyle('body', 4, 600)
    expect(lightSmall.fontFamily).toBe('Onest-Regular')
    expect(boldLarge.fontFamily).toBe('Onest-SemiBold')
    expect(boldLarge.fontSize!).toBeGreaterThan(lightSmall.fontSize!)
  })

  it('keeps Money buttons, mood/risk colours and MoneyLookScope byte-for-byte identical across all 8 themes × 3 icon styles × 5 text steps × 3 weights', () => {
    function Probe() {
      const p = usePalette()
      const icon = useIconStyle()
      const amount = textStyle('amount')
      return createElement(
        'div',
        null,
        JSON.stringify({
          accent: p.accent,
          accentText: p.accentText,
          amount,
          danger: p.mood.danger,
          glow: p.glow,
          icon,
          money: p.money,
          onMoney: p.onMoney,
          themeName: p.themeName,
        }),
      )
    }

    for (const base of ['daylight', 'twilight'] as const) {
      setBase(base)
      const baselinePalette = paletteFor(base, 'violet')
      let baselineMarkup: string | null = null

      for (const theme of THEME_NAMES) {
        const p = paletteFor(base, theme)
        // Money buttons, danger, caution and market colours never shift with theme even outside MoneyLookScope
        expect(p.money).toBe(baselinePalette.money)
        expect(p.onMoney).toBe(baselinePalette.onMoney)
        expect(p.mood).toEqual(baselinePalette.mood)
        expect(p.market).toEqual(baselinePalette.market)

        setThemeColor(theme)
        for (const iconStyle of ICON_STYLES) {
          setIconStyle(iconStyle)
          for (const step of TEXT_STEPS) {
            setTextStep(step)
            for (const weight of TEXT_WEIGHTS) {
              setTextWeight(weight)
              const markup = renderToStaticMarkup(createElement(MoneyLookScope, null, createElement(Probe)))
              if (baselineMarkup === null) baselineMarkup = markup
              else expect(markup).toBe(baselineMarkup)
            }
          }
        }
      }
    }
  })

  it('never calls network fetch during local wallpaper operations', async () => {
    const fetchSpy = jest.fn()
    const prevFetch = global.fetch
    global.fetch = fetchSpy as unknown as typeof fetch
    try {
      forgetLocalWallpaper()
      jest.doMock('expo-image-picker', () => ({
        launchImageLibraryAsync: async () => ({ assets: [], canceled: true }),
      }))
      const result = await pickLocalWallpaperPhoto()
      expect(result).toBeNull()
      expect(fetchSpy).not.toHaveBeenCalled()
    } finally {
      global.fetch = prevFetch
      jest.dontMock('expo-image-picker')
    }
  })
})
