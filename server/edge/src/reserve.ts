// The reserve: names that nobody claims in the app or reserves on the site. Short names (1–3 characters)
// are out of reach of the name rules; everything else in the reserve is listed here, by group:
//
//   service         words of the service itself (admin, support, lunko…), as they are, and some of them
//                   inside a name wherever they stand as a whole (SERVICE_SUBSTRINGS, serviceWordInside);
//                   `lunko` anywhere in a name but in a surname (`lunkov`, `lunkova`…; lunkoInside)
//   crypto_finance  crypto and finance terms, coins, networks and tickers        src/reserved/crypto-finance.ts
//   common_words    the most used English words of four letters or more          src/reserved/common-words.ts
//   places          countries and cities, Ukrainian cities in Latin letters      src/reserved/places.ts
//   brands          brands, which go only to the brand's real owner after a check src/reserved/brands.ts
//
// A name is reserved in every look-alike spelling too: the check runs on its skeleton (0 → o, 1 and i → l,
// no `_`), so `b1tcoin`, `bitco_in` and `bltcoin` are as reserved as `bitcoin`. Ordinary first names are
// never reserved, but for the words the owner chose to keep as words (OWNER_KEPT in test/reserve.test.ts:
// satoshi, tesla, vienna…). Our own services claim service names with their keys (`SERVICE_KEYS`, e.g. `mia_demo`).

import { BRANDS } from './reserved/brands.ts'
import { COMMON_WORDS } from './reserved/common-words.ts'
import { CRYPTO_FINANCE } from './reserved/crypto-finance.ts'
import { PLACES } from './reserved/places.ts'
import { skeleton } from './names.ts'

export type ReserveGroup = 'service' | 'crypto_finance' | 'common_words' | 'places' | 'brands'

/** Words of the service itself, kept back as whole names. */
export const SERVICE_WORDS: readonly string[] = [
  'about',
  'account',
  'admin',
  'administrator',
  'android',
  'billing',
  'coingecko',
  'contact',
  'dflow',
  'everyone',
  'founder',
  'founders',
  'help',
  'helpdesk',
  'info',
  'mia_demo',
  'moderator',
  'noreply',
  'official',
  'owner',
  'payments',
  'privacy',
  'root',
  'security',
  'seeker',
  'settings',
  'solana',
  'staff',
  'support',
  'system',
  'team',
  'terms',
  'verified',
  'wallet',
]

/**
 * Service words kept back inside a name too, so that nobody poses as the service: `lunko_help`,
 * `officialbank`, `adm1n_olena`, `lunkoapp`, `admin2`. Only where the word stands as a whole (see
 * `serviceWordInside`), so that `badminton`, `olena_lunkova`, `unofficial` and `supporter` stay free.
 */
export const SERVICE_SUBSTRINGS: readonly string[] = [
  'admin',
  'helpdesk',
  'lunko',
  'moderator',
  'noreply',
  'official',
  'security',
  'support',
  'verified',
]

/**
 * What a service word may be joined to and still read as the service: another service word, or one of
 * these. `realadmin`, `officialbank`, `getsupport`, `adminai`, `the_lunko_team`.
 */
export const SERVICE_AFFIXES: readonly string[] = [
  'ai',
  'app',
  'apps',
  'bank',
  'bot',
  'bots',
  'care',
  'center',
  'centre',
  'ceo',
  'chat',
  'crew',
  'desk',
  'dev',
  'devs',
  'get',
  'global',
  'help',
  'hq',
  'hub',
  'id',
  'inc',
  'info',
  'labs',
  'mail',
  'mod',
  'mods',
  'my',
  'news',
  'online',
  'pay',
  'real',
  'service',
  'staff',
  'team',
  'the',
  'try',
  'wallet',
  'web',
]

/**
 * Two-letter country codes, joined to a service word the same way: `adminua`, `support_us`. Not the codes
 * that are also English word parts after or before one (`er`, `ly`, `in`, `is`, `at`…), so that
 * `supporter`, `officially` and `insecurity` stay free.
 */
export const SERVICE_COUNTRY_CODES: readonly string[] = [
  'ae',
  'ar',
  'au',
  'be',
  'bg',
  'br',
  'ca',
  'ch',
  'cn',
  'cz',
  'de',
  'dk',
  'ee',
  'eg',
  'es',
  'eu',
  'fi',
  'fr',
  'gb',
  'ge',
  'gr',
  'hu',
  'ie',
  'il',
  'it',
  'jp',
  'ke',
  'kr',
  'kz',
  'lt',
  'lv',
  'md',
  'mx',
  'ng',
  'nl',
  'no',
  'nz',
  'pl',
  'pt',
  'ro',
  'sa',
  'se',
  'sg',
  'sk',
  'tr',
  'ua',
  'uk',
  'us',
  'za',
]

/** Every listed group with its names; a name lives in one group only (test/reserve.test.ts). */
export const RESERVE_LISTS: readonly (readonly [ReserveGroup, readonly string[]])[] = [
  ['service', SERVICE_WORDS],
  ['crypto_finance', CRYPTO_FINANCE],
  ['common_words', COMMON_WORDS],
  ['places', PLACES],
  ['brands', BRANDS],
]

const BY_SKELETON = new Map<string, ReserveGroup>()
for (const [group, names] of RESERVE_LISTS) {
  for (const name of names) if (!BY_SKELETON.has(skeleton(name))) BY_SKELETON.set(skeleton(name), group)
}
const alternatives = (words: readonly string[]) =>
  [...new Set(words.map(skeleton))].sort((a, b) => b.length - a.length).join('|')
const JOINED = alternatives([...SERVICE_WORDS, ...SERVICE_SUBSTRINGS, ...SERVICE_AFFIXES, ...SERVICE_COUNTRY_CODES])
/**
 * A service word (or its plural: `admins`), alone or joined only to other service words, affixes and
 * country codes, in look-alike spelling.
 */
const SERVICE_WHOLE = new RegExp(`^(?:${JOINED})*(?:${alternatives(SERVICE_SUBSTRINGS)})s?(?:${JOINED})*$`)

const LUNKO = skeleton('lunko')

/**
 * Whether `lunko` stands anywhere in `handle`, in look-alike spelling (`getlunko`, `lunkoai`, `lunkos`,
 * `lunk0_ua`, `l_u_n_k_o`), but in a surname: `lunko` followed straight by `v` in the same `_` part
 * (`lunkov`, `olena_lunkova`, `lunkovych`) is a family name, not the service.
 */
export function lunkoInside(handle: string): boolean {
  return [...handle.split('_').filter(Boolean), handle].some((part) => {
    const folded = skeleton(part)
    for (let at = folded.indexOf(LUNKO); at >= 0; at = folded.indexOf(LUNKO, at + 1)) {
      if (folded[at + LUNKO.length] !== 'v') return true
    }
    return false
  })
}

/**
 * Whether a service word stands as a whole inside `handle`: `lunko` anywhere but in a surname
 * (`lunkoInside`), or one of its `_` parts, or the name with its `_` taken out, is a service word on its
 * own or in the plural, with digits before or after it, or joined only to other service words, affixes
 * and country codes. Look-alike spellings count (`adm1n`, `lunk0`). A word that merely contains one
 * (`badminton`, `lunkova`, `unofficial`, `supporter`) does not.
 */
export function serviceWordInside(handle: string): boolean {
  if (lunkoInside(handle)) return true
  const parts = [...handle.split('_').filter(Boolean), handle.replace(/_/g, '')]
  return parts.some((part) => {
    const bare = part.replace(/^\d+|\d+$/g, '')
    return [part, bare].some((candidate) => candidate !== '' && SERVICE_WHOLE.test(skeleton(candidate)))
  })
}

/** The reserve group of a name, in any look-alike spelling, or null when it is not reserved. */
export function reserveGroup(handle: string): ReserveGroup | null {
  const listed = BY_SKELETON.get(skeleton(handle))
  if (listed) return listed
  return serviceWordInside(handle) ? 'service' : null
}

export function isReserved(handle: string): boolean {
  return reserveGroup(handle) !== null
}
