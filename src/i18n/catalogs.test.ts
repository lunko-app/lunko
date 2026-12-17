import { describe, expect, it, jest } from '@jest/globals'

import { DESKTOP_COPY } from '@/desktop/desktop-copy'
import { NOTIFICATION_COPY } from '@/features/notifications/notification-copy'
import { DEVICES_COPY } from '@/features/account/devices-copy'
import { LINK_COPY } from '@/features/account/link-copy'
import { RECOVERY_COPY } from '@/features/account/recovery-copy'
import { RECOVERY_KEY_COPY } from '@/features/account/recovery-key-copy'
import { CHATS_COPY } from '@/features/chats/chats-copy'
import { FIND_COPY } from '@/features/chats/find-copy'
import { INVITE_COPY } from '@/features/chats/invite-copy'
import { FEEDBACK_COPY } from '@/features/feedback/feedback-copy'
import { LENS_COPY } from '@/features/lens/lens-copy'
import { DURESS_COPY } from '@/features/lock/duress-copy'
import { LOCK_COPY } from '@/features/lock/lock-copy'
import { MARKET_COPY } from '@/features/market/market-copy'
import { MARKET_SCREEN_COPY } from '@/features/market/market-screen-copy'
import { RISK_COPY } from '@/features/market/util/risk-signals'
import { MY_LUNKO_COPY } from '@/features/my-lunko/my-lunko-copy'
import { ONBOARDING_COPY } from '@/features/onboarding/onboarding-copy'
import { PAY_COPY } from '@/features/pay/pay-copy'
import { SAFETY_COPY } from '@/features/safety/safety-copy'
import { SAVED_COPY } from '@/features/saved/saved-copy'
import { SETTINGS_COPY } from '@/features/settings/settings-copy'
import { SPACES_COPY } from '@/features/spaces/spaces-copy'
import { SWAP_COPY } from '@/features/swap/swap-copy'
import { MONEY_COPY } from '@/features/wallet/money-copy'
import { type Catalog, NAMED_LANGUAGES } from '@/i18n/catalog'
import { CATALOGS } from '@/i18n/catalogs'
import { copyIn, UI_LANGUAGES } from '@/i18n/language'
import { KIT_COPY } from '@/ui/kit-copy'

// The account store reads the phone's storage; this test needs only the dictionaries.
jest.mock('@/features/account/data-access/account-store', () => ({ useReaderLanguage: () => 'en' }))

// The type already fails the build on a missing or extra line; this test catches what a type cannot: an empty line,
// a line left in English, a function that drops what it was given, and a source dictionary no catalog translates.

const SOURCES: Record<Exclude<keyof Catalog, 'languageNames' | 'format'>, { en: unknown; uk: unknown }> = {
  chats: CHATS_COPY,
  desktop: DESKTOP_COPY,
  notifications: NOTIFICATION_COPY,
  devices: DEVICES_COPY,
  duress: DURESS_COPY,
  feedback: FEEDBACK_COPY,
  find: FIND_COPY,
  invite: INVITE_COPY,
  kit: KIT_COPY,
  lens: LENS_COPY,
  link: LINK_COPY,
  lock: LOCK_COPY,
  market: MARKET_COPY,
  marketScreen: MARKET_SCREEN_COPY,
  money: MONEY_COPY,
  myLunko: MY_LUNKO_COPY,
  onboarding: ONBOARDING_COPY,
  recovery: RECOVERY_COPY,
  recoveryKey: RECOVERY_KEY_COPY,
  pay: PAY_COPY,
  risk: RISK_COPY,
  safety: SAFETY_COPY,
  saved: SAVED_COPY,
  settings: SETTINGS_COPY,
  spaces: SPACES_COPY,
  swap: SWAP_COPY,
}

/** Words that are the same in every language: names, tickers, units, attribution. */
const SAME_EVERYWHERE =
  /^(?:[\p{Lu}\d\s.,:;/·•+−–—%$€₴@#()'’"«»„“”!?&×→←↑↓≈<>=*_-]*|LUNKO|Lunko|Mia|Solana|Seeker|OK|SOL|USDC|USDT|SKR|DFlow|Helius|CoinGecko|GeckoTerminal|Google|ML Kit|Privacy Rings|Lunko Edge|Solana Pay|GT Score)$/u

type Leaf = { path: string; value: unknown }

function leaves(value: unknown, path = ''): Leaf[] {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    return Object.entries(value).flatMap(([key, v]) => leaves(v, path ? `${path}.${key}` : key))
  }
  if (Array.isArray(value)) return value.flatMap((v, i) => leaves(v, `${path}[${i}]`))
  return [{ path, value }]
}

function call(fn: unknown, arity: number): string | Error {
  try {
    const args = Array.from({ length: arity }, (_, i) => `«ARG${i}»`)
    const out = (fn as (...a: unknown[]) => unknown)(...args)
    return String(out)
  } catch (error) {
    return error as Error
  }
}
/**
 * Words a language writes exactly as English does: checked by hand, one by one. Anything else equal to the
 * English line is a line someone forgot to translate.
 */
const SAME_AS_ENGLISH: Partial<Record<string, readonly string[]>> = {
  de: [
    'Top',
    'Auto',
    'Chats',
    'Details',
    'Memes',
    'Mint',
    'Orange',
    'Original',
    'Pink',
    'Pools',
    'Route',
    'Status',
    'Token',
    'Top 10',
    'Wallet',
    'Spam',
    'Feedback',
  ],
  es: ['Top', 'Auto', 'Chats', 'Idea', 'Memes', 'Original', 'Pools', 'Spam', 'Token', 'Top 10'],
  fr: [
    'Top',
    'Auto',
    'Crypto',
    'Danger',
    'Menu',
    'Message',
    'Mobile',
    'Moments',
    'Orange',
    'Original',
    'Pools',
    'Possible',
    'Route',
    'Signature',
    'Spam',
    'Top 10',
    'Violet',
    'Volume',
  ],
  id: ['Email', 'Menu', 'Spam', 'Volume'],
  lt: ['Auto'],
  lv: ['Auto', 'Top 10'],
  pl: ['Top', 'Auto', 'Menu', 'Spam', 'Status', 'Token', 'Top 10'],
  pt: ['Top', '1h', '24h', '30d', '7d', 'Menu', 'Spam', 'Volume'],
  tr: ['Spam'],
  vi: ['Email', 'Menu'],
}

describe('interface catalogs', () => {
  it('every catalog language has a catalog', () => {
    for (const language of UI_LANGUAGES) {
      if (language === 'en' || language === 'uk') continue
      expect(CATALOGS[language]).toBeDefined()
    }
  })

  for (const [language, catalog] of Object.entries(CATALOGS)) {
    describe(language, () => {
      for (const [part, source] of Object.entries(SOURCES)) {
        it(`${part}: same lines as English, none empty, none left in English`, () => {
          const english = new Map(leaves(source.en).map((l) => [l.path, l.value]))
          const translated = leaves(catalog[part as keyof typeof SOURCES])
          expect(translated.map((l) => l.path).sort()).toEqual([...english.keys()].sort())
          const untranslated: string[] = []
          const empty: string[] = []
          const dropped: string[] = []
          for (const { path, value } of translated) {
            const en = english.get(path)
            if (typeof value === 'string') {
              if (!value.trim() && (en as string).trim()) empty.push(path)
              else if (value === en && !SAME_EVERYWHERE.test(value) && !SAME_AS_ENGLISH[language]?.includes(value))
                untranslated.push(`${path}: ${value}`)
            } else if (typeof value === 'function') {
              expect(typeof en).toBe('function')
              const arity = (en as (...a: unknown[]) => unknown).length
              const want = call(en, arity)
              const got = call(value, arity)
              if (want instanceof Error) continue
              if (got instanceof Error) {
                dropped.push(`${path}: throws ${got.message}`)
                continue
              }
              if (!got.trim()) empty.push(path)
              for (let i = 0; i < arity; i++) {
                const arg = `«ARG${i}»`
                if (want.includes(arg) && !got.includes(arg)) dropped.push(`${path}: drops argument ${i}`)
              }
            } else {
              expect(typeof value).toBe(typeof en)
            }
          }
          expect(empty).toEqual([])
          expect(dropped).toEqual([])
          expect(untranslated).toEqual([])
        })
      }

      it('names every reader language the chats name', () => {
        for (const code of NAMED_LANGUAGES) expect(catalog.languageNames[code]?.trim()).toBeTruthy()
      })

      it('has the formatter words', () => {
        const { age, asOf, noData, units } = catalog.format
        expect(noData.trim()).toBeTruthy()
        expect(asOf.trim()).toBeTruthy()
        for (const unit of Object.values(units)) expect(unit.trim()).toBeTruthy()
        expect(age.underHour.trim()).toBeTruthy()
        for (const fn of [age.hours, age.days, age.months, age.years]) expect(fn(3)).toContain('3')
      })
    })
  }

  it('a source dictionary reads in a catalog language through copyIn', () => {
    expect(copyIn(KIT_COPY, 'de')).toBe(CATALOGS.de.kit)
    expect(copyIn(KIT_COPY, 'uk')).toBe(KIT_COPY.uk)
    expect(copyIn(KIT_COPY, 'en')).toBe(KIT_COPY.en)
  })
})
