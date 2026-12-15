import { describe, expect, it } from '@jest/globals'

import { DESKTOP_COPY } from '@/desktop/desktop-copy'
import { copyIn } from '@/i18n/language'
import { UI_LANGUAGES } from '@/i18n/languages'

// The window that cannot open its store says what happened and what to do, in every language:
// never "restart LUNKO" (a sealed store stays sealed after a restart), never a technical word.

/** "Restart LUNKO", as each language said it before. */
const RESTART =
  /restart|перезапус|neu starten|starte lunko neu|reinici|käivita|redémarr|mulai ulang|paleisk|restartē|uruchom|yeniden başlat|khởi động lại/i
const TECHNICAL = /dpapi|indexeddb|tauri|webview|secure.?kv|crypt|\b0x|devnet|rpc|error|помилк/i

function screenLines(language: (typeof UI_LANGUAGES)[number]): string[] {
  const copy = copyIn(DESKTOP_COPY, language)
  return [copy.failedTitle, copy.failedBody, copy.tryAgain, copy.saved.failed, ...Object.values(copy.sealed)]
}

describe('the window that cannot open its store', () => {
  it.each(UI_LANGUAGES)('in %s, offers a way on and never asks for a restart', (language) => {
    const lines = screenLines(language)
    expect(lines.every((line) => line.trim().length > 0)).toBe(true)
    for (const line of lines) {
      expect(line).not.toMatch(RESTART)
      expect(line).not.toMatch(TECHNICAL)
    }
  })

  it.each(UI_LANGUAGES.filter((language) => language !== 'en'))('in %s, is translated', (language) => {
    const here = copyIn(DESKTOP_COPY, language)
    const english = DESKTOP_COPY.en
    expect(here.sealed.title).not.toBe(english.sealed.title)
    expect(here.sealed.body).not.toBe(english.sealed.body)
    expect(here.sealed.confirmBody).not.toBe(english.sealed.confirmBody)
    expect(here.failedBody).not.toBe(english.failedBody)
  })

  it('names the Windows password reset and starting over on this computer', () => {
    expect(DESKTOP_COPY.uk.sealed.body).toContain('скидання пароля Windows')
    expect(DESKTOP_COPY.uk.sealed.startOver).toBe('Почати наново на цьому комп’ютері')
    expect(DESKTOP_COPY.en.sealed.body).toContain('Windows password reset')
    expect(DESKTOP_COPY.en.sealed.startOver).toBe('Start over on this computer')
  })
})
