import { describe, expect, it, jest } from '@jest/globals'

import { SETTINGS_COPY } from '@/features/settings/settings-copy'
import { CATALOGS } from '@/i18n/catalogs'

// The catalogs read nothing from the phone; this test needs only the dictionaries.
jest.mock('@/features/account/data-access/account-store', () => ({ useReaderLanguage: () => 'en' }))

// A name the sheet refuses passes for LUNKO or for Mia. Mia is LUNKO's own bot, so the caution says the name
// belongs to LUNKO: "looks like LUNKO" was untrue for "Mia" (T-216).
const BELONGS_TO_LUNKO = {
  de: 'Dieser Name gehört LUNKO. Wähle einen anderen.',
  en: 'This name belongs to LUNKO. Choose another.',
  es: 'Este nombre pertenece a LUNKO. Elige otro.',
  et: 'See nimi kuulub LUNKO-le. Vali teine.',
  fr: 'Ce nom appartient à LUNKO. Choisissez-en un autre.',
  id: 'Nama ini milik LUNKO. Pilih nama lain.',
  lt: 'Šis vardas priklauso LUNKO. Pasirink kitą.',
  lv: 'Šis vārds pieder LUNKO. Izvēlies citu.',
  pl: 'To imię należy do LUNKO. Wybierz inne.',
  pt: 'Este nome pertence ao LUNKO. Escolha outro.',
  ru: 'Это имя принадлежит LUNKO. Выбери другое.',
  tr: 'Bu ad LUNKO’ya ait. Başka bir ad seçin.',
  uk: 'Це ім’я належить LUNKO. Обери інше.',
  vi: 'Tên này thuộc về LUNKO. Hãy chọn tên khác.',
} as const

describe('the name sheet refuses a name that is LUNKO’s', () => {
  it('says the name belongs to LUNKO in English and Ukrainian', () => {
    expect(SETTINGS_COPY.en.friendsName.ours).toBe(BELONGS_TO_LUNKO.en)
    expect(SETTINGS_COPY.uk.friendsName.ours).toBe(BELONGS_TO_LUNKO.uk)
  })

  it.each(Object.keys(CATALOGS) as (keyof typeof CATALOGS)[])('says the same in %s', (code) => {
    expect(CATALOGS[code].settings.friendsName.ours).toBe(BELONGS_TO_LUNKO[code])
  })
})
