import { describe, expect, it } from '@jest/globals'
import { existsSync } from 'node:fs'
import { join } from 'node:path'

import appJson from '../../app.json'
import { TOKENS } from '@/ui/tokens.generated'

// Android draws the launcher icon and the splash screen before any of our code runs, so their colours
// live in app.json and cannot read the tokens. These checks keep them equal to the tokens and keep
// the logo images the brand's masters (scripts/sync-logo.mjs), never the template ones.

type Splash = {
  backgroundColor: string
  dark: { backgroundColor: string; image: string }
  image: string
  imageWidth: number
}
type Expo = {
  android: {
    adaptiveIcon: Record<'backgroundColor' | 'backgroundImage' | 'foregroundImage' | 'monochromeImage', string>
  }
  icon: string
  ios?: { icon?: string }
  plugins: (string | [string, unknown])[]
  web: { favicon: string }
}

const expo = (appJson as unknown as { expo: Expo }).expo
const splash = expo.plugins.find(
  (plugin): plugin is [string, Splash] => Array.isArray(plugin) && plugin[0] === 'expo-splash-screen',
)?.[1]

// Android 12 shows the splash icon on a 288 dp square and keeps only a circle 192 dp across. The
// farthest opaque pixel of lunko-mark-on-*-512.png lies 0.68 of the image's width from its centre.
const SPLASH_CIRCLE_DP = 192
const MARK_REACH = 0.68

describe('the logo in app.json', () => {
  it('opens on the Daylight canvas, and on the Twilight canvas in the dark system theme', () => {
    expect(splash?.backgroundColor).toBe(TOKENS.color.daylight.bg.canvas)
    expect(splash?.dark.backgroundColor).toBe(TOKENS.color.twilight.bg.canvas)
  })

  it('puts the mark with its eye on the splash: the dark body on Daylight, the light body on Twilight', () => {
    expect(splash?.image).toBe('./assets/images/logo/lunko-mark-on-light-512.png')
    expect(splash?.dark.image).toBe('./assets/images/logo/lunko-mark-on-dark-512.png')
  })

  it('keeps the whole splash mark inside the circle Android 12 shows', () => {
    expect((splash?.imageWidth ?? Infinity) * MARK_REACH).toBeLessThanOrEqual(SPLASH_CIRCLE_DP / 2)
  })

  it('gives the launcher icon the Twilight background of its background layer', () => {
    expect(expo.android.adaptiveIcon.backgroundColor).toBe(TOKENS.color.twilight.bg.canvas)
  })

  it('takes every icon from the logo masters and none from the template', () => {
    const images = [
      ...Object.entries(expo.android.adaptiveIcon)
        .filter(([key]) => key !== 'backgroundColor')
        .map(([, path]) => path),
      expo.icon,
      expo.web.favicon,
      splash?.image ?? '',
      splash?.dark.image ?? '',
    ]
    expect(expo.ios?.icon).toBeUndefined()
    for (const path of images) {
      expect(path).toMatch(/^\.\/assets\/images\/logo\/lunko-[a-z0-9-]+\.png$/)
      expect(existsSync(join(__dirname, '../..', path))).toBe(true)
    }
  })
})
