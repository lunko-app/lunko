import type { Catalog } from '@/i18n/catalog'
import type { CatalogLanguage } from '@/i18n/languages'

import { de } from './de'
import { es } from './es'
import { et } from './et'
import { fr } from './fr'
import { id } from './id'
import { lt } from './lt'
import { lv } from './lv'
import { pl } from './pl'
import { pt } from './pt'
import { ru } from './ru'
import { tr } from './tr'
import { vi } from './vi'

// Every interface language besides English and Ukrainian (DECISIONS G-12). The record type makes a
// language without a catalog fail the build, and the Catalog type does the same for a missing line.
// Terms come from the product glossary in each language; lines about privacy, money and risk say
// what the approved English and Ukrainian lines say, no more.

export const CATALOGS: Record<CatalogLanguage, Catalog> = { de, es, et, fr, id, lt, lv, pl, pt, ru, tr, vi }
