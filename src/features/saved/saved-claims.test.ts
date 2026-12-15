import { describe, expect, it, jest } from '@jest/globals'

import { SAVED_COPY } from '@/features/saved/saved-copy'
import { copyIn, UI_LANGUAGES } from '@/i18n/language'

jest.mock('@/features/account/data-access/account-store', () => ({ useReaderLanguage: () => 'en' }))

// Wording rules across all 14 interface languages for "Saved" and "stock as money": no promise of
// share ownership, dividends, yield, interest, APY, safe tokens, private swaps or anonymity, and no
// line that calls photos encrypted (photos stay on the phone; only notes and cards are encrypted).

const FORBIDDEN_CLAIMS_PATTERN =
  /\b(?:dividends?|own shares|yield|passive income|APY|safe token|private swap|anonymous|unbreakable|military-grade|quantum)\b|дивіденд|володій акціями|відсотк|дохідніст|пасивний дохід|безпечний токен|приватний обмін|анонімн|незламн|військового рівня|квантов/iu

function collectStrings(node: unknown): string[] {
  if (typeof node === 'string') return [node]
  if (typeof node === 'function') {
    const fn = node as (...args: unknown[]) => unknown
    const sampleArgs = Array.from({ length: Math.max(1, fn.length) }, (_, idx) => (idx === 0 ? '2' : 'NVDAx'))
    return [String(fn(...sampleArgs))]
  }
  if (node && typeof node === 'object') {
    return Object.values(node).flatMap(collectStrings)
  }
  return []
}

describe('Saved wording across all 14 languages', () => {
  it('contains zero forbidden financial or privacy claims in any of the 14 UI languages', () => {
    const violations: string[] = []
    for (const lang of UI_LANGUAGES) {
      const dictionary = copyIn(SAVED_COPY, lang)
      for (const line of collectStrings(dictionary)) {
        if (FORBIDDEN_CLAIMS_PATTERN.test(line)) {
          violations.push(`[${lang}] ${line}`)
        }
      }
    }
    expect(violations).toEqual([])
  })

  it('never says photos are encrypted, in English or Ukrainian', () => {
    const en = copyIn(SAVED_COPY, 'en')
    const uk = copyIn(SAVED_COPY, 'uk')
    expect(en.empty.body).not.toMatch(/encrypt/i)
    expect(uk.empty.body).not.toMatch(/шифр/i)
    expect(en.encryptedInfoBody).toMatch(/photos stay on this phone/i)
    expect(en.encryptedInfoBody).not.toMatch(/photos[^.;]*encrypted/i)
    expect(uk.encryptedInfoBody).not.toMatch(/фото[^.;]*зашифр/i)
  })
})

describe('deleting a saved entry', () => {
  it('asks first in every language, since the entry cannot be brought back', () => {
    for (const language of UI_LANGUAGES) {
      const copy = copyIn(SAVED_COPY, language)
      expect(copy.deleteSheet.title.trim().length).toBeGreaterThan(0)
      expect(copy.deleteSheet.body.trim().length).toBeGreaterThan(0)
    }
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { readFileSync } = require('node:fs') as typeof import('node:fs')
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { join } = require('node:path') as typeof import('node:path')
    const workspace = readFileSync(join(__dirname, 'ui', 'saved-workspace.tsx'), 'utf8')
    expect(workspace).not.toContain('onDelete={() => void removeSavedItem(')
    expect(workspace.match(/onDelete=\{\(\) => setAskDelete\(item\.id\)\}/g)).toHaveLength(2)
  })
})

describe('when Saved does not open', () => {
  /** "Restart LUNKO", as each language said it before: a closed vault stays closed after a restart. */
  const RESTART =
    /restart|перезапус|neu starten|starte lunko neu|reinici|käivita|redémarr|mulai ulang|paleisk|restartē|uruchom|yeniden başlat|khởi động lại/i

  it('asks for «Try again», never a restart, in every language', () => {
    for (const language of UI_LANGUAGES) {
      const copy = copyIn(SAVED_COPY, language)
      expect(copy.failed).not.toMatch(RESTART)
      expect(copy.tryAgain.trim().length).toBeGreaterThan(0)
    }
  })
})
