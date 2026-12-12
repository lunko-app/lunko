import { describe, expect, it } from '@jest/globals'

import { MY_LUNKO_COPY } from '@/features/my-lunko/my-lunko-copy'
import { CATALOGS } from '@/i18n/catalogs'
import { UI_LANGUAGES } from '@/i18n/languages'

function collectStrings(node: unknown, out: string[] = []): string[] {
  if (typeof node === 'string') {
    out.push(node)
    return out
  }
  if (typeof node === 'function') {
    out.push(String((node as (n: number) => string)(3)))
    return out
  }
  if (node && typeof node === 'object') {
    for (const val of Object.values(node)) collectStrings(val, out)
  }
  return out
}

describe('My LUNKO 14-language glossary & honesty compliance (G-12, B-07, B-09)', () => {
  it('provides non-empty strings for all 14 UI languages without competitor names or technical jargon', () => {
    expect(UI_LANGUAGES).toHaveLength(14)

    for (const lang of UI_LANGUAGES) {
      const dict = lang === 'en' || lang === 'uk' ? MY_LUNKO_COPY[lang] : CATALOGS[lang].myLunko
      expect(dict).toBeDefined()
      const strings = collectStrings(dict)
      expect(strings.length).toBeGreaterThan(45)
      for (const text of strings) {
        expect(text.trim().length).toBeGreaterThan(0)
        // Never name other messengers in layout/customization copy (MY_LUNKO §64) or leak technical words (B-09)
        expect(text).not.toMatch(/\b(?:Telegram|WhatsApp|Discord|Slack|WeChat|Signal|iMessage)\b/i)
        expect(text).not.toMatch(/\b(?:devnet|RPC|XMTP|MLS|MWA|SIWS|MMKV)\b/i)
      }
    }
  })

  it('uses fixed Ukrainian glossary terms and zero forbidden synonyms (docs/GLOSSARY.md)', () => {
    const uk = MY_LUNKO_COPY.uk
    expect(uk.tools.wallpaper).toBe('Тло')
    expect(uk.layoutSection).toBe('Розкладка')
    expect(uk.layouts.bottom.title).toBe('Знизу')
    expect(uk.layouts.island.title).toBe('Острівець')
    expect(uk.layouts.top.title).toBe('Вгорі')
    expect(uk.layouts.side.title).toBe('Збоку')
    expect(uk.layouts.custom.title).toBe('Своя')
    expect(uk.lunkoPositions.around.title).toBe('Поруч')
    expect(uk.lunkoPositions.quiet.title).toBe('Тихо')
    expect(uk.lunkoPositions.off.title).toBe('Без Lunko')
    expect(uk.sections.saved.title).toBe('Збережене')
    expect(uk.sections.moments.title).toBe('Моменти')

    const allUk = collectStrings(uk).join(' ')
    expect(allUk).not.toMatch(/шпалер|обої|лейаут|таб-бар|навбар|пресет|конструктор|сторіс|saved messages/i)
  })
})
