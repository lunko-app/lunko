import { describe, expect, it, jest } from '@jest/globals'

import { SAVED_COPY } from '@/features/saved/saved-copy'
import { copyIn, UI_LANGUAGES } from '@/i18n/language'

jest.mock('@/features/account/data-access/account-store', () => ({ useReaderLanguage: () => 'en' }))

// Enforces CLAIMS.md red lines across all 14 interface languages for «Збережене» (T-137)
// and «Акція як гроші» (T-206): zero promises of share ownership, dividends, yield, interest,
// APY, safe tokens, private swaps, or anonymity.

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

describe('T-137 & T-206 CLAIMS.md compliance across all 14 languages', () => {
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
})
