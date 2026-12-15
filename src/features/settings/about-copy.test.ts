import { describe, expect, it, jest } from '@jest/globals'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { SETTINGS_COPY } from '@/features/settings/settings-copy'
import { copyIn, UI_LANGUAGES } from '@/i18n/language'

jest.mock('@/features/account/data-access/account-store', () => ({ useReaderLanguage: () => 'en' }))

// «About LUNKO» speaks the person's language. Only the attribution lines of CoinGecko, GeckoTerminal and Google and
// Google's notice stay word for word in English, as their sources require.

describe('the About page', () => {
  it.each(UI_LANGUAGES.filter((language) => language !== 'en'))('is translated in %s', (language) => {
    const here = copyIn(SETTINGS_COPY, language).aboutPage
    const english = SETTINGS_COPY.en.aboutPage
    for (const key of Object.keys(english) as (keyof typeof english)[]) {
      expect(here[key].trim().length).toBeGreaterThan(0)
      expect(here[key]).not.toBe(english[key])
    }
  })

  it('draws no English line of its own, only the attribution lines', () => {
    const source = readFileSync(join(__dirname, 'settings-feature-about.tsx'), 'utf8')
    for (const line of [
      'Translation<',
      'Market data',
      "Google's notice",
      'translated on this phone',
      'not a verdict',
      'fixed script',
    ]) {
      expect(source).not.toContain(line)
    }
    for (const attribution of [
      'Data provided by CoinGecko',
      'On-chain data provided by GeckoTerminal',
      'Cloud Translation by Google',
    ]) {
      expect(source).toContain(attribution)
    }
  })
})
