/* eslint-disable @typescript-eslint/no-require-imports -- each catalog is read on first use, not at start */
import type { Catalog } from '@/i18n/catalog'
import type { CatalogLanguage } from '@/i18n/languages'

// Every interface language besides English and Ukrainian. The record type makes a
// language without a catalog fail the build, and the Catalog type does the same for a missing line.
// Terms come from the product glossary in each language; lines about privacy, money and risk say
// what the approved English and Ukrainian lines say, no more.
//
// The app speaks one language at a time, so a catalog is read the first time its language is asked
// for: a start in German never runs the other eleven.

type Module<K extends CatalogLanguage> = Record<K, Catalog>

const LOADERS: Record<CatalogLanguage, () => Catalog> = {
  de: () => (require('./de') as Module<'de'>).de,
  es: () => (require('./es') as Module<'es'>).es,
  et: () => (require('./et') as Module<'et'>).et,
  fr: () => (require('./fr') as Module<'fr'>).fr,
  id: () => (require('./id') as Module<'id'>).id,
  lt: () => (require('./lt') as Module<'lt'>).lt,
  lv: () => (require('./lv') as Module<'lv'>).lv,
  pl: () => (require('./pl') as Module<'pl'>).pl,
  pt: () => (require('./pt') as Module<'pt'>).pt,
  ru: () => (require('./ru') as Module<'ru'>).ru,
  tr: () => (require('./tr') as Module<'tr'>).tr,
  vi: () => (require('./vi') as Module<'vi'>).vi,
}

function lazyCatalogs(): Record<CatalogLanguage, Catalog> {
  const catalogs = {} as Record<CatalogLanguage, Catalog>
  for (const language of Object.keys(LOADERS) as CatalogLanguage[]) {
    let loaded: Catalog | undefined
    Object.defineProperty(catalogs, language, {
      enumerable: true,
      get: () => (loaded ??= LOADERS[language]()),
    })
  }
  return Object.freeze(catalogs)
}

export const CATALOGS: Readonly<Record<CatalogLanguage, Catalog>> = lazyCatalogs()
